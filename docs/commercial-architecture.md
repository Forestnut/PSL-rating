# FaceLab — Architektura komercyjna i plan skalowania

Dokument opisuje konkretne kroki przejścia z darmowej wersji alfa (`Vercel Hobby` + `Supabase Free`) do produkcyjnego produktu komercyjnego bez przepisywania rdzenia aplikacji (`@facelab/domain` + SPA w `apps/web`).

---

## 0. Punkt wyjścia i zasada kosztowa (Unit Economics)

FaceLab ma nietypową przewagę kosztową względem typowych aplikacji „AI face rater”:

- **Detekcja 468+ punktów (MediaPipe `0.10.35` WASM)**, **triangulacja i podgląd 3D (`mesh3dTriangles.ts`)**, **91+ metryk i silnik scoringu (`@facelab/domain`)**, **symulator What-If** oraz **generowanie kart `/share#<payload>`** wykonują się w **100% po stronie urządzenia użytkownika**.
- **COGS na darmowego użytkownika lokalnego ≈ $0,00 / mies.** (jednorazowy cache statycznego bundle'a JS/WASM z CDN).
- Koszty infrastruktury rosną wyłącznie przy świadomych funkcjach chmurowych: synchronizacji zdjęć/analiz, dużych grupach znajomych i zarządzanych wywołaniach LLM/Vision AI — czyli dokładnie tam, gdzie pojawia się plan płatny (`Cloud Pro` / `Creator`).

---

## 1. Checklista przejścia: Hobby / Alpha → Produkcja komercyjna

Przed uruchomieniem pierwszej płatności Stripe lub kampanii komercyjnej muszą zostać zamknięte poniższe punkty:

| Obszar | Stan obecny (Alpha) | Wymaganie komercyjne | Konkretna akcja |
| --- | --- | --- | --- |
| **Hosting SPA** | Vercel Hobby (`facelab-alpha.vercel.app`) | **Vercel Pro** (warunki Vercel zabraniają komercji na Hobby) | Upgrade zespołu do Pro, podpięcie własnej domeny (np. `facelab.app`), włączenie ochrony Deployment Protection dla preview. |
| **Baza i Auth** | Supabase Free (pauza po 7 dniach bez ruchu, brak PITR, limit SMTP) | **Supabase Pro** | Upgrade projektu produkcyjnego + osobny projekt `staging`; dzienne backupy / PITR; podniesienie limitów połączeń i Storage (100 GB w cenie). |
| **Poczta i szablony** | Domyślny serwer Supabase Auth (kilka maili/h) | **Własny serwer SMTP** (np. Resend / Postmark) | Konfiguracja rekordów SPF/DKIM/DMARC na domenie i wklejenie gotowych szablonów z `supabase/email-templates/`. |
| **Backend API (`apps/api`)** | NestJS gotowy lokalnie (`/api/ai/*`, `PasswordGuard`) | Publiczny serwis za reverse proxy / Fly.io / Railway / Render | Wdrożenie kontenera NestJS na osobnej subdomenie (`api.facelab.app`), konfiguracja `FACELAB_WEB_ORIGIN` (ścisły CORS), włączenie JWT Auth z Supabase zamiast pojedynczego hasła developerskiego. |
| **Prywatność i sieć** | Zero telemetrii firm trzecich (`third-party.e2e.ts`) | Utrzymanie `0.10.35` MediaPipe + ścisłe CSP | Nagłówek `Content-Security-Policy` z listą dozwolonych hostów (`connect-src` tylko własne API i Supabase), brak pikselów reklamowych, opcjonalny monitoring błędów backendu bez PII i bez payloadów zdjęć. |
| **Zgodność prawna** | `/privacy` (RODO art. 9), `/terms` (18+, niemedyczne) | Przegląd prawny pod jurysdykcję UE/PL + USA | Wpisanie finalnych danych administratora (spółka / JDG, adres kontaktowy IOD/DPO), akceptacja regulaminu i zgody 18+ przy rejestracji w bazie. |

---

## 2. Subskrypcje Stripe + synchronizacja przez NestJS `apps/api` i RLS (`user_plans`)

Płatności i zmiana uprawnień **nigdy** nie mogą być zapisywane bezpośrednio z klienta ani bez weryfikacji podpisu webhooka.

### 2.1 Schemat tabeli `user_plans` i RLS w Postgresie

Nowa migracja Supabase (do dodania przy uruchomieniu płatności):

```sql
create type public.app_plan as enum ('free', 'pro', 'creator', 'admin');
create type public.subscription_status as enum ('active', 'trialing', 'past_due', 'canceled', 'incomplete');

create table public.user_plans (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan public.app_plan not null default 'free',
  status public.subscription_status not null default 'active',
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

create table public.stripe_webhook_events (
  event_id text primary key,
  event_type text not null,
  processed_at timestamptz not null default now()
);

alter table public.user_plans enable row level security;
alter table public.stripe_webhook_events enable row level security;

-- Użytkownik widzi wyłącznie własny plan; nie ma żadnych polityk INSERT/UPDATE/DELETE dla klienta.
create policy "plans: owner reads" on public.user_plans
  for select using (user_id = auth.uid());
```

### 2.2 Role i plany w JWT Custom Claims

Aby polityki RLS w bazie i guardy w NestJS (`apps/api`) działały bez dodatkowych zapytań na każdym żądaniu:

1. **Synchronizacja z `apps/api` (`service_role`):** po otrzymaniu zdarzenia Stripe, worker NestJS aktualizuje `public.user_plans` **oraz** wywołuje `supabaseAdmin.auth.admin.updateUserById(userId, { app_metadata: { plan } })` (lub korzysta z *Supabase Custom Access Token Hook* czytającego `public.user_plans`).
2. **Dlaczego `app_metadata`, a nigdy `user_metadata`:** użytkownik może edytować `user_metadata` z poziomu przeglądarki przez `supabase.auth.updateUser(...)`, natomiast `app_metadata` jest wyłącznie do odczytu po stronie klienta i podpisywane w JWT przez Supabase Auth.
3. **Dozwolone role/plany:** `free`, `pro`, `creator`, `admin`.
   - `free`: lokalna aplikacja bez limitu + podstawowe limity chmury (np. 60 zdjęć w `/rate` i `/groups`).
   - `pro`: synchronizacja analiz, wyższe limity Storage, pakiet zapytań do zarządzanego Cloud AI.
   - `creator`: presety eksportu 9:16, brak znaków wodnych wersji darmowej, rozszerzone zestawy porównań.
   - `admin`: dostęp do kolejki moderacji i flag funkcji (tylko przypisywane ręcznie poza Stripe!).

### 2.3 Przepływ Stripe w NestJS (`apps/api/src/billing/`)

- `POST /api/billing/checkout` (wymaga ważnego Supabase JWT): tworzy lub pobiera `stripe_customer_id`, generuje sesję `Stripe Checkout` z `client_reference_id = userId` oraz `metadata.user_id`.
- `POST /api/billing/portal` (wymaga JWT): zwraca jednorazowy link do *Stripe Customer Portal* (anulowanie, zmiana karty, faktury).
- `POST /api/billing/webhook` (publiczny endpoint z **wyłączonym** `PasswordGuard` / JWT, ale z `rawBody: true`):
  1. Weryfikuje podpis `stripe.webhooks.constructEvent(rawBody, signature, STRIPE_WEBHOOK_SECRET)`.
  2. Sprawdza idempotentność przez `INSERT INTO stripe_webhook_events (event_id, ...)` — duplikat zwraca `200 OK` bez ponownej mutacji.
  3. Obsługuje wyłącznie konkretne zdarzenia: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`.
  4. Mapuje `price_id` po stronie serwera (nigdy z payloadu klienta!) na `free` / `pro` / `creator` i aktualizuje `user_plans` + `app_metadata.plan`.

---

## 3. Panel Admina, Moderacja i Feature Flags

Gdy pojawią się funkcje społecznościowe (publiczne zestawienia, forum, klipy Reels/TikTok), moderacja nie może być „ukrytą stroną w Reactcie”.

### 3.1 Kontrola dostępu

- Warstwa 1 (JWT + API): dedykowany `AdminGuard` w NestJS sprawdzający `jwt.app_metadata.plan === 'admin'` (weryfikowane kryptograficznie przez JWKS Supabase, nigdy przez parametr URL czy nagłówek z przeglądarki).
- Warstwa 2 (Baza RLS): tabele moderacyjne i audytowe dopuszczają dostęp wyłącznie wtedy, gdy `(auth.jwt() -> 'app_metadata' ->> 'plan') = 'admin'`.

### 3.2 Kolejka zgłoszeń i audyt (`moderation_reports`, `admin_audit_log`)

- **`moderation_reports`**: `id`, `reporter_id`, `target_type` (`'photo' | 'group' | 'share_post' | 'comment'`), `target_id`, `reason` (`'non_consensual' | 'minor_suspected' | 'harassment' | 'spam'`), `status` (`'open' | 'reviewing' | 'resolved' | 'dismissed'`), `assigned_admin_id`, `resolution_note`, `created_at`.
- **Priorytet natychmiastowego ukrycia:** zgłoszenia typu `minor_suspected` lub `non_consensual` automatycznie przełączają flagę widoczności zasobu (`is_quarantined = true`) do czasu weryfikacji przez moderatora.
- **`admin_audit_log`** (append-only): zapisuje każdą decyzję (`admin_id`, `action`, `target_id`, `reason`, `created_at`), bez możliwości usunięcia historii moderacji przez zwykłych użytkowników.

### 3.3 Feature Flags (`feature_flags`)

Prosta tabela konfiguracyjna (cache'owana po stronie API na 30 s i eksponowana w `/api/config/flags`):

- `pro_cloud_sync` — włączanie synchronizacji analiz dla kohorty beta/Pro.
- `managed_cloud_ai` — globalny bezpiecznik (*kill-switch*) na wypadek skoku kosztów LLM lub awarii dostawcy.
- `public_forum` / `creator_reels_export` — stopniowe udostępnianie nowych modułów bez ponownego wdrożenia frontu.

---

## 4. Roadmapa Creator (TikTok / Reels) i Profile Referencyjne

### 4.1 Eksporty wideo / social (9:16)

- Rozszerzenie `InteractiveResultCard` oraz `FaceMesh3D` o renderowanie klatek/animacji w proporcji `9:16` (1080×1920) pod TikTok/Reels/Shorts: płynny obrót siatki 3D, wybrane 3–4 metryki z wyjaśnieniem „dlaczego wynik taki jest” i wyłączalne dane identyfikujące.
- Cały render klatek odbywa się lokalnie przez `OffscreenCanvas` / `MediaRecorder` w przeglądarce — zero kosztów transkodowania wideo na serwerze.

### 4.2 Profile referencyjne — bezpieczeństwo licencyjne i prawne

Publiczne wykorzystywanie wizerunku osób trzecich (np. celebrytów) w komercyjnej aplikacji niesie wysokie ryzyko roszczeń z tytułu prawa do wizerunku (art. 81 ustawy o prawie autorskim i prawach pokrewnych, *Right of Publicity*) oraz naruszenia praw autorskich do fotografii.

Zasady dla komercyjnego FaceLab:

1. **Nigdy nie redystrybuujemy cudzych zdjęć bez pisemnej licencji komercyjnej (*model release*).**
2. **Publiczne profile referencyjne = czyste wektory i sylwetki:** w aplikacji komercyjnej profil referencyjny (np. archetypy proporcji lub anonimowe punkty odniesienia) przechowuje wyłącznie **zanonimizowane współrzędne landmarków, uśrednione zakresy metryk oraz syntetyczne/wektorowe sylwetki 2D/3D**.
3. **Zbiory danych ML i kalibracja:**
   - Zbiory niekomercyjne (`SCUT-FBP5500`, `MEBeauty`, niejasny status `MUCT`, modele `FLAME` z licencją NC) są **wykluczone** z produktu komercyjnego.
   - Kalibracja komercyjna opiera się wyłącznie na zbiorach z jawną licencją dopuszczającą użytek komercyjny (np. `London Set` — CC BY 4.0 przy spełnieniu atrybucji i ocenie praw do wizerunku) oraz własnych porównaniach par zebranych z osobną zgodą komercyjną.

---

## 5. Rejestr zgód biometrycznych (RODO art. 9)

Zdjęcia twarzy i współrzędne landmarków służące do analizy geometrycznej wymagają w modelu komercyjnym pełnej rozliczalności na gruncie art. 9 RODO (dane szczególnej kategorii).

### 5.1 Tabela `biometric_consents` (append-only consent ledger)

```sql
create table public.biometric_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  consent_type text not null check (consent_type in (
    'age_18_plus',
    'cloud_photo_storage',
    'shared_group_display',
    'external_vision_ai',
    'calibration_dataset'
  )),
  policy_version text not null,
  granted boolean not null,
  surface text not null,
  created_at timestamptz not null default now()
);

alter table public.biometric_consents enable row level security;
create policy "consents: owner reads and inserts" on public.biometric_consents
  for select using (user_id = auth.uid());
create policy "consents: owner appends" on public.biometric_consents
  for insert with check (user_id = auth.uid());
```

- Każde udzielenie lub wycofanie zgody dopisuje **nowy wiersz** (nigdy nie nadpisuje historii), dzięki czemu łatwo udowodnić, na jaką wersję polityki (`policy_version`) użytkownik wyraził zgodę i kiedy ją cofnął.
- Cofnięcie `shared_group_display` albo usunięcie konta przez `delete_my_account()` natychmiast usuwa powiązane zdjęcia z Storage i z `set_photos`.
- Analiza wyłącznie lokalna (IndexedDB) nie wysyła zdjęć do chmury — jej przetwarzanie pozostaje w pełnej kontroli przeglądarki użytkownika.

---

## 6. Strategia kontroli kosztów (utrzymanie marży i ochrona przed nadużyciami)

| Warstwa kosztowa | Ryzyko przy skali | Zabezpieczenie techniczne |
| --- | --- | --- |
| **Detekcja i 3D** | Koszt GPU/CPU na serwerze | **100% po stronie klienta** (MediaPipe WASM `0.10.35` + Canvas2D Delaunay). Koszt serwera = $0. |
| **Storage zdjęć w chmurze** | Wgrywanie wielkich plików RAW/HEIC (5–15 MB) | Obowiązkowy downscale w przeglądarce przed wysłaniem (dłuższy bok `1280 px`, JPEG ~150 kB + miniatura `480 px`), twardy limit `1 MB` w konfiguracji bucketa `photos`, limity wierszy na plan (`60` Free / np. `1000` Pro) egzekwowane triggerem SQL. |
| **Zarządzane AI (LLM / Vision)** | Zapętlenia i nadużycia kluczy API | Twarde limity tokenów i zapytań per użytkownik (`rate limit` + `monthly_ai_credits` w `apps/api`), priorytet dla deterministycznego trybu offline (`buildOfflineInsights`) i darmowej lokalnej Ollamy, automatyczny circuit-breaker przy przekroczeniu budżetu dziennego. |
| **Karty do udostępniania (`/share`)** | Koszty generowania obrazków OG i bazy pod publiczne linki | Zaprojektowane **bez bazy i bez serwera**: dane liczbowe kodowane lokalnie w `#fragment` adresu URL (`shareLink.ts`). Ruch wirusowy z TikToka/WhatsAppa nie obciąża Postgresa ani Storage. |
