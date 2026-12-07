# FaceLab — plan końcowy (od 2026-12-07)

Jeden plan na całą resztę prac, podzielony na samodzielne paczki. Każda paczka to **jeden większy, tematyczny PR**
i da się ją oddać osobnemu agentowi bez znajomości reszty. Plan jest oszczędny na tokeny: najpierw to, co Jakub
widzi i czego brakuje (P0–P4), potem jakość (P5–P6), na końcu rzeczy, które można pominąć lub odłożyć.

Źródła: [`roadmap.md`](./roadmap.md) (wizja i etapy), [`cloud-setup.md`](./cloud-setup.md) (Supabase, Google),
[`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md) (zasady kodu, §15 znane braki), wiadomość Jakuba z 2026-12-07.
Roadmapa zostaje opisem wizji; ten plik zastępuje jej listę „co dalej” dla etapów 2–4.

## Zasady wspólne dla każdej paczki

1. **AI zawsze opcjonalne.** Nic z tej listy nie może wymagać klucza ani serwera AI. Ekran bez AI ma mówić to wprost.
2. **Po polsku w dokumentach i opisach PR; interfejs zostaje po angielsku** (decyzja o i18n: P7, do pominięcia).
3. **Teksty dla nietechnicznego looksmaxera**: krótko, bez „pillar”, „engine”, „aggregation”, „landmark id”, nazw
   zmiennych środowiskowych. Żargon przenosimy do sekcji „Zaawansowane” (zwiniętej), nie kasujemy.
4. **Oszczędność**: zdjęcie ląduje w chmurze tylko po kompresji (P2); nic nowego nie trafia do Supabase bez limitu.
5. **Testy**: uruchamiaj tylko to, co dotyczy zmiany (`pnpm --filter … test -- <plik>`), pełny zestaw tylko raz na
   końcu. E2E w przeglądarce nie działa w kontenerze, więc nowe widoki sprawdzaj `views.e2e.ts` po `pnpm build`
   (patrz `docs/architecture.md`) albo zrzutem Playwrighta do `docs/screens/<obszar>/`.
6. **PR**: atrybucja i asygnacja według zasad projektu; gałąź `claude/<temat>-<timestamp>`; nie mergujemy sami.
   Po zmianie wyglądu: zrzuty przed/po w opisie PR i krótka lista punktów „co się zmieniło” (prośba Jakuba).
7. **Konflikty**: P0 dotyka wspólnych kontrolek (`components/ui/Controls.tsx`), więc leci pierwsze. Pozostałe paczki
   zaczynają od zaktualizowanego `main`.
8. Po paczce: krótka aktualizacja `roadmap.md` (odhaczenie) i, gdy trzeba, `PROJECT_GUIDELINES.md` §15.

## Kolejność i zależności

```
P0 kontrolki i język UI ──┬─> P1 konta i e-mail
(S/M, pierwsze)           ├─> P2 pamięć i usuwanie  ──> P3 dodawanie zdjęcia (kadr, płeć)
                          └─> P4 zrozumiałe ekrany (4a Settings+Library, 4b Scoring/AI/Report)
P5 usterki z audytu  (po P4, bo część leży w tych samych plikach)
P6 lepsze landmarki  (niezależne, można równolegle z P1–P4; dotyka tylko lib/detection*)
P7 odłożone / do pominięcia (3D, model profilu, i18n, coach)
```

Dla Jakuba (nie dla agenta): kroki ręczne są zebrane w sekcji „Co musi zrobić Jakub” na końcu.

| Paczka | Rozmiar | Priorytet | Zależy od |
| --- | --- | --- | --- |
| P0 Kontrolki i język | S/M | najwyższy | brak |
| P1 Konta, Google, e-mail | M | wysoki | P0 (Field, FileInput nie są potrzebne, ale `Input`/walidacja tak) |
| P2 Pamięć i usuwanie | M/L | wysoki | P0 |
| P3 Zdjęcie przed dodaniem | M | wysoki | P0, P2 (wspólna kompresja) |
| P4a Settings i Library | M | wysoki | P0 |
| P4b Scoring, AI, Report | L | wysoki | P0, P4a (wspólne wzorce „Zaawansowane”) |
| P5 Usterki | S/M | średni | P4 |
| P6 Landmarki | M | średni | brak |
| P7 Odłożone | — | niski | — |

Gdy zabraknie tokenów: **P0, P1, P2 i P4a** dają największą widoczną różnicę. P3 i P4b są drugie. P6 i P5 można
zamknąć w jednym małym PR. P7 w ogóle nie ruszamy.

---

## Krótki audyt: konkretne usterki (stan `main` 2026-12-07)

Audyt zrobiony czytaniem kodu i istniejących zrzutów, bez przeklikania żywej aplikacji. Oznaczenie
**[kod]** = potwierdzone w kodzie, **[sprawdzić]** = trzeba zobaczyć na żywo (to pierwszy krok P5).

| # | Usterka | Gdzie | Paczka |
| --- | --- | --- | --- |
| U1 | **Brak logowania Google na `/account`.** Przycisk jest, ale ukryty za `FACELAB_AUTH_GOOGLE=on` (domyślnie wyłączone) i dostawca nie jest włączony w Supabase. Kod gotowy, brak konfiguracji. [kod] | `pages/Account.tsx`, `lib/cloud.ts` | P1 + Jakub |
| U2 | Rejestracja: jedno pole hasła, brak „Repeat password”, walidacja tylko `minLength`, brak wskaźnika siły, brak sprawdzenia formatu e-maila przed wysyłką, błąd dopiero po odpowiedzi serwera. [kod] | `pages/Account.tsx:220-260` | P1 |
| U3 | Mail potwierdzający i reset hasła to **domyślne szablony Supabase** („Supabase Auth”, brak nazwy FaceLab). Zmienia się je w panelu Supabase, nie w repo. | Supabase → Authentication → Emails | P1 + Jakub |
| U4 | **Natywne `<input type="file">` bez stylu** w 5 miejscach. [kod] | `NewAnalysis.tsx:224`, `Rate.tsx:211`, `Settings.tsx:764`, `Profiles.tsx:538`, `analysis/ImageActions.tsx:155` | P0 |
| U5 | **`Select`** to natywny `<select>` z tekstowym znakiem „▼” i wysokością 32 px (za mało na dotyk), drugi natywny select w liście parametrów. [kod] | `components/ui/Controls.tsx:144`, `components/results/ParameterList.tsx:123` | P0 |
| U6 | **Settings (1181 linii)** wygląda jak panel dewelopera: `FACELAB_API_PASSWORD`, ścieżka `/models/face_landmarker.task`, „base URL”, „bearer token”, klucze dostawców, wszystko na jednej długiej stronie. [kod] | `pages/Settings.tsx` | P4a |
| U7 | **Metric Library (789 linii)** miesza katalog metryk z kreatorem własnych metryk (język wyrażeń, „Landmark ids”, „Language reference”, „Reference line presets”) i zapisanymi promptami FaceGPT. Zwykła osoba widzi dokumentację języka programowania. [kod] | `pages/Library.tsx` | P4a |
| U8 | **Scoring**: „Engine settings”, „Layer blend”, „Pillars”, „Regions”, „Missing inputs”, „How this number was produced”, „aggregation”. Nic nie mówi, co zrobić z wynikiem. [kod] | `pages/analysis/Scoring.tsx` (653 linie) | P4b |
| U9 | **AI**: pierwszym widokiem jest „Task routing” (dostawca i model per zadanie), bez zdania „AI jest opcjonalne, wynik i raport działają bez niego”. Na wdrożeniu `facelab-alpha` API AI nie jest wystawione, więc strona może pokazywać błąd zamiast jasnej informacji. [kod/sprawdzić] | `pages/analysis/AI.tsx` | P4b |
| U10 | **Wynik i dwie liczby**: indeks harmonii (geometria) i szacowana ocena ludzi (1–7) obok siebie bez prostego wyjaśnienia; skala PSL wciąż nieskalibrowana (render testowy ma 7.38 „High”). Użytkownik nie wie, której liczbie ufać. [kod, roadmapa etap 1] | `components/results/ScoreCards.tsx`, `Results.tsx` | P4b |
| U11 | **Report**: ostrzeżenie „experimental…” jest, ale raport drukuje się z przeglądarki (print), a przy wyniku „partial” (mało wprowadzonych danych) nie mówi wyraźnie, że liczby są niepełne. [kod/sprawdzić] | `pages/analysis/Report.tsx` | P4b |
| U12 | **Rate faces wysyła zdjęcia do chmury w 1800 px, JPEG 0.9** (setki kB każde), bez limitu liczby i bez miniatur; lista pokazuje pełne pliki. Przy darmowym 1 GB Storage i 5 GB transferu to najszybsza droga do wyczerpania limitu. [kod] | `pages/Rate.tsx:98`, `lib/image.ts` (`MAX_STORAGE_EDGE`) | P2 |
| U13 | **Brak usuwania konta** razem z plikami (Supabase nie usunie użytkownika z plikami w Storage). Brak też „usuń moje głosy / wyczyść stare porównania”. [kod, cloud-setup.md] | brak | P2 |
| U14 | **Lokalne dane rosną bez końca**: do 40 snapshotów po ~100 kB na analizę, zdjęcia w IndexedDB, brak narzędzia „posprzątaj stare”. Settings pokazuje tylko szacunek miejsca. [kod] | `store/auto-snapshot.ts`, `Settings.tsx` | P2 |
| U15 | **Płeć wybierana ręcznie jako „Target sex-typical reference”** (żargon, domyślnie „none”), bez potwierdzenia przy imporcie; w Rate płeć trzeba podać przy każdym zdjęciu. Nie ma kadrowania ani obrotu przed dodaniem. [kod] | `NewAnalysis.tsx:48,329`, `Rate.tsx` | P3 |
| U16 | **Detekcja tylko z przodu**: profil nigdy nie jest wykrywany automatycznie (około 60° twarz znika), role zdjęć (przód/bok) nie są wnioskowane, punkty ukryte przez obrót są zgłaszane jako wykryte. Znane (§15), zmierzone w `docs/research/`. [kod] | `lib/detection.ts` | P6 (przód), P7 (profil) |
| U17 | Pierwszy automatyczny snapshot nowej analizy jest pusty (0 % pokrycia). Znane od 2026-11-17, nie ruszane. [kod] | `store/auto-snapshot.ts` | P5 |
| U18 | `responsive.e2e.ts` odwołuje się do usuniętego menu i nie działa; CI nie uruchamia testów przeglądarkowych. Zostaje `views.e2e.ts` jako aktualny. [pamięć projektu] | `apps/web/e2e/synthetic/` | P5 (usunąć lub naprawić) |
| U19 | Interfejs po angielsku, odbiorcy po polsku i angielsku. Decyzja produktowa, nie błąd. | cały UI | P7 |

---

## P0. Kontrolki i język UI (S/M) — pierwsze

**Cel:** formularze wyglądają jak reszta aplikacji (jasny Apple-like, szkło) i nadają się na telefon; jedna
konwencja tekstów.

**Zakres**
- Nowy komponent `FileInput` (`components/ui/Controls.tsx` lub nowy `FileInput.tsx`): ukryty natywny input, duży
  przycisk „Choose photo”, strefa przeciągnij-i-upuść, nazwa wybranego pliku, stan błędu, obsługa klawiatury.
  Podmienić w 5 miejscach z U4. Zachować istniejące `accept`/`multiple` i testy ładowania plików.
- Nowy `Select`: ostylowany (własna strzałka w SVG zamiast „▼”), min. wysokość 44 px na dotyk, pełny zakres klawiatury,
  nadal natywny `<select>` pod spodem (dostępność, mobile pickers). Podmienić także `ParameterList.tsx:123`.
  Jeśli ostylowanie natywnego nie wystarczy: Radix Select (decyzja agenta, bez nowych ciężkich zależności).
- Sprawdzić `Input`, `Textarea`, `Switch`, `Slider` pod kątem tej samej wysokości, focusu i stanów błędu/disabled.
- Krótka reguła tekstów w `PROJECT_GUIDELINES.md` §9 (słownik: „pillar” → „Category”, „engine” → „scoring method”
  itp.; pełna lista zamian jest wynikiem P4, tu tylko zasada i 5–10 przykładów).

**Pliki:** `apps/web/src/components/ui/Controls.tsx`, nowy `FileInput`, 5 stron z U4, `ParameterList.tsx`,
`styles/globals.css`.

**Kryteria ukończenia:** zero surowych `<input type="file">` i `<select>` poza komponentami (grep w teście lintującym
lub teście jednostkowym); testy `input-states.test.tsx` rozszerzone o `FileInput` i `Select`; zrzuty desktop i
telefon (320 px) w `docs/screens/controls/`; `pnpm lint`, `typecheck`, testy web zielone.

**Zależności:** brak. **Rozmiar:** S/M.

---

## P1. Konta, rejestracja, Google, e-mail (M)

**Cel:** logowanie i rejestracja wyglądają jak w normalnej aplikacji i działają z Google; mail z Supabase jest
markowy.

**Zakres (kod)**
- Rejestracja: pole „Repeat password”, walidacja na żywo przy wyjściu z pola (format e-maila, min. długość,
  zgodność haseł, wskaźnik siły bez zależności ciężkich, np. prosta reguła długość + różnorodność), przycisk
  nieaktywny z podpowiedzią co jest nie tak, pokaż/ukryj hasło, `autocomplete` poprawne dla menedżerów haseł.
- Logowanie: ten sam komponent pola, błędy po ludzku (rozszerzyć `describeAuthError`, test w
  `auth-errors.test.ts`), „Forgot password” jako osobny, widoczny krok.
- Po rejestracji ekran „Check your inbox” z adresem, przyciskiem „Send again” (z odliczaniem) i wyjaśnieniem o
  folderze spam.
- Google: usunąć zależność od ukrytego przełącznika **gdy konfiguracja jest kompletna**: przycisk widoczny, jeśli
  Supabase jest skonfigurowany (`isCloudConfigured`) i `FACELAB_AUTH_GOOGLE !== "off"` (domyślnie włączone;
  `off` wyłącza). Zaktualizować `cloud-setup.md` i `.env.example`. Jasny komunikat, gdy dostawca nie jest włączony w
  Supabase („Google sign-in is not set up yet”) zamiast surowego błędu.
- Szablony e-mail w repo: `supabase/email-templates/{confirm-signup,reset-password,magic-link,change-email}.html`
  (jasne, prosta marka FaceLab: nazwa w nagłówku, jeden przycisk, tekst „Ignore this e-mail if it wasn’t you”,
  stopka z adresem aplikacji), z zmiennymi Supabase (`{{ .ConfirmationURL }}`, `{{ .SiteURL }}`), i temat każdego
  maila zapisany w `docs/cloud-setup.md`. Szablon bez zewnętrznych obrazów (blokowane przez klientów poczty).
- Dokumentacja krok po kroku w `cloud-setup.md`: wklejenie szablonów (Authentication → Emails), polskie lub angielskie
  tematy, uwaga o limicie domyślnego SMTP (kilka maili/godz.). **Nazwa nadawcy „Supabase Auth” zmienia się tylko z
  własnym SMTP** (np. Resend; wymaga własnej domeny) — opisać to uczciwie i nie robić tego teraz.

**Zakres (Jakub, patrz koniec):** konfiguracja Google, wklejenie szablonów, ewentualne wyłączenie „Confirm e-mail”
na czas testów.

**Pliki:** `pages/Account.tsx`, `lib/cloud.ts`, `components/ui/Controls.tsx` (z P0), `supabase/email-templates/`,
`docs/cloud-setup.md`, `.env.example`, testy `auth-errors.test.ts`, nowy `account-validation.test.ts`.

**Kryteria ukończenia:** czysta funkcja walidacji z testami (pusty e-mail, zły format, hasła różne, za krótkie,
poprawne); rejestracja bez „Repeat password” niemożliwa; przycisk Google widoczny przy skonfigurowanym Supabase;
szablony przechodzą prosty test (zawierają `{{ .ConfirmationURL }}`, nie zawierają `<script>` ani zdalnych
obrazów); zrzuty ekranu Account (logowanie, rejestracja, błędy).

**Zależności:** P0. **Rozmiar:** M.

---

## P2. Pamięć i usuwanie danych (M/L)

**Cel:** darmowy Supabase (500 MB baza, 1 GB pliki, 5 GB transferu) i przeglądarka nie zapychają się; użytkownik
sam usuwa stare rzeczy.

**Zakres: chmura**
- **Kompresja przy wysyłce**: nowa funkcja `prepareUploadBlobs(decoded)` w `lib/image.ts` zwracająca
  `{ full, thumb }`: pełny 1280 px dłuższy bok, JPEG 0.8 (cel ≈ 120–200 kB), miniatura 480 px (cel ≈ 25 kB).
  Rate wysyła oba (`<id>.jpg`, `<id>.thumb.jpg`), listy i ranking pokazują **tylko miniatury**; pełny plik tylko w
  parze do głosowania. (Stare zdjęcia bez miniatury działają jak dotąd.)
- **Limity po stronie bazy**, nie tylko UI: migracja `supabase/migrations/2026…_limits.sql`: trigger ograniczający
  liczbę `photos` na konto (domyślnie 60) i `comparisons` na konto (np. 5000), z czytelnym komunikatem błędu;
  ustawić `file_size_limit` zasobnika (np. 1 MB) tam, gdzie migracja już zarządza zasobnikiem. Testy w
  `supabase/tests/` (uruchamiane `supabase/tests/run.sh`).
- **Usuwanie**: w Rate przyciski „Delete my votes” (czyści `comparisons` rater_id = ja), usuwanie zdjęcia kasuje plik
  i miniaturę (istnieje dla pliku, dodać miniaturę), zbiorczy „Delete photos older than…”.
- **Usuń konto** (Account): najpierw klient usuwa wszystkie swoje pliki przez API Storage (lista po prefiksie
  własnego id), potem wywołuje funkcję SQL `delete_my_account()` (`security definer`, kasuje `auth.users` dla
  `auth.uid()`; wiersze `photos`/`comparisons` znikają kaskadowo). Bez klucza `service_role`, bez Edge Function, nic
  poza migracją po stronie Supabase. Potwierdzenie przez wpisanie e-maila. Test SQL: cudze konto nie do ruszenia.
- **Pokaż zużycie**: w Account/Rate „Używasz 12 z 60 zdjęć · ok. 3 MB” (z listy obiektów; bez zapytań kosztownych).

**Zakres: przeglądarka**
- Nowy podekran „Your data” (część Settings lub osobna strona, wspólnie z P4a, patrz niżej): zajęte miejsce
  (`navigator.storage.estimate`), liczba analiz i snapshotów, przyciski „Delete old snapshots (keep latest 5)”,
  „Delete analyses not opened for 90 days” z listą do odznaczenia i potwierdzeniem, usuwanie pojedynczych
  zapisanych porównań, jeśli aplikacja je przechowuje (sprawdzić `Compare.tsx`, `store/analysis.ts`). Użyć istniejących
  operacji store (kolejka zapisu zostaje nietknięta), każdą destrukcyjną akcję opatrzyć potwierdzeniem; eksport kopii
  przed usunięciem jako podpowiedź.
- Prośba o trwałe przechowywanie: `navigator.storage.persist()` jako jawny przycisk w „Your data” (L6 w
  `docs/saving-limits.md`).

**Zakres: Vercel (wdrożenia)**
- Ustawić retencję wdrożeń projektu `facelab` (Settings → Build & Deployment → Deployment Retention, np. preview 1
  miesiąc, błędne 3 dni, produkcyjne bez zmian) i usunąć stare podglądy. Agent próbuje przez Vercel MCP
  (`update_project` / `list_deployments`); jeśli konektor tego nie pozwala, dopisuje do „Co musi zrobić Jakub”. Nie
  usuwać wdrożenia produkcyjnego ani aliasu `facelab-alpha`.

**Pliki:** `lib/image.ts`, `pages/Rate.tsx`, `pages/Account.tsx`, `pages/Settings.tsx` (sekcja danych),
`store/analysis.ts` (tylko wołanie istniejących operacji), `supabase/migrations/`, `supabase/tests/`,
`docs/cloud-setup.md`, `docs/saving-limits.md` (L6, aktualizacja).

**Kryteria ukończenia:** test jednostkowy kompresji (wymiar i rozmiar poniżej progu na zdjęciu testowym); testy SQL
limitów i `delete_my_account`; nowe wysyłane zdjęcie ≤ 250 kB, miniatura ≤ 50 kB; lista w Rate ładuje miniatury;
usunięcie zdjęcia kasuje oba pliki; „Delete account” działa na koncie testowym lokalnego Postgresa;
dokumentacja opisuje migrację (jedna droga, zgodnie z `cloud-setup.md`).

**Zależności:** P0. **Rozmiar:** M/L (można rozbić na P2a chmura, P2b przeglądarka, jeśli PR rośnie).

---

## P3. Dodawanie zdjęcia: kadr, płeć, kontrola jakości (M)

**Cel:** zanim zdjęcie trafi do analizy lub chmury, użytkownik widzi twarz, potwierdza płeć, kadruje i obraca.

**Zakres**
- Wspólny komponent `PhotoPrep` (modal lub krok w `NewAnalysis` i `Rate`): podgląd, **kadr** (przeciąganie/
  skalowanie, proporcje: wolne / 4:5 / 1:1, domyślnie dopasowany do twarzy z marginesem), **obrót** w krokach 90°
  i suwak ±15° (prostowanie), przycisk „Reset”. Wynik: nowy `Blob` przez istniejący potok `lib/image.ts`
  (użyć `cropRegion` jeśli pasuje). Bez zewnętrznych bibliotek kadrowania, jeśli to wystarczy na canvasie (pointer
  events + touch).
- **Wstępna kontrola**: uruchomić detekcję na podglądzie i pokazać „Face found / No face / More than one face” oraz
  istniejące ostrzeżenia jakości (`quality.ts`: ostrość, światło, poza). Zdjęcie bez twarzy nie jest blokowane w
  analizie (ręczne punkty działają), ale w Rate jest.
- **Płeć**: pytanie „Which describes this person?” z dwoma jasnymi przyciskami (nie select), **domyślnie poprzedni
  wybór, nigdy automatyczny bez potwierdzenia**. W `NewAnalysis` zastępuje „Target sex-typical reference”
  (zachować wartości `targetSex`/`referenceSex`). W Rate ta sama kontrolka, wymagana przed wysłaniem.
  *Automatyczne wykrywanie płci*: **nie w tej paczce.** MediaPipe Face Landmarker nie podaje płci; model
  klasyfikujący wymaga wyboru licencji, pomiaru błędów i uwagi o stronniczości. Zamiast tego krótka notatka
  `docs/research/sex-detection.md` (opcje, licencje, ryzyko, rekomendacja „tylko podpowiedź do potwierdzenia, po
  stronie przeglądarki, opcjonalna”), ~1 strona. Implementacja dopiero po decyzji Jakuba.
- Kompresja z P2 zostaje punktem wyjścia dla wysyłki do Rate; `PhotoPrep` zwraca już obciętą wersję.

**Pliki:** nowe `components/analysis/PhotoPrep.tsx` (+ ewentualnie `lib/crop.ts` z czystą matematyką kadru i
testami), `pages/NewAnalysis.tsx`, `pages/Rate.tsx`, `lib/image.ts`.

**Kryteria ukończenia:** testy jednostkowe `lib/crop.ts` (granice, proporcje, obrót); obsługa dotyku; zrzuty
(desktop, telefon); analiza z kadrem ma poprawne wymiary obrazu w store; notatka o płci zapisana; bez regresji
`import-detect.e2e.ts` (uruchomić lokalnie, jeśli się da, inaczej `views.e2e.ts`).

**Zależności:** P0 (FileInput, przyciski), P2 (kompresja). **Rozmiar:** M.

---

## P4a. Settings i Library po ludzku (M)

**Cel:** to nie panel dewelopera. Typowy użytkownik nie musi widzieć niczego technicznego.

**Zakres**
- **Settings** podzielić na zakładki lub sekcje: *Account & data* (konto, zużycie, usuwanie, kopia — łączy z P2),
  *Appearance* (motyw), *Analysis defaults* (profil, płeć, automatyczna detekcja), *Privacy* (co jest lokalnie, co
  w chmurze), a wszystko techniczne (klucze AI, API password, adresy modeli, diagnostyka detektora, „Test pipeline”)
  w jednej zwiniętej sekcji **Advanced**, domyślnie zamkniętej, z jednym zdaniem „Most people never need this”.
  Zmienne środowiskowe nigdy w nagłówkach ani etykietach widocznych poza Advanced. Rozbić 1181-liniowy plik na
  komponenty (`pages/settings/*`), bez zmiany zachowania.
- **Metric Library** → dwie rzeczy: *Metrics* (katalog: nazwa po ludzku, co mierzy, dlaczego ważne, zakres, poziom
  dowodów, filtr „Face / Profile / …”) i **Advanced → Custom metrics** (kreator, język wyrażeń, id punktów, linie
  referencyjne). Zapisane prompty FaceGPT przenieść do ekranu FaceGPT albo Advanced. Tekst w kartach metryk bez
  wzorów w pierwszym planie (wzór po rozwinięciu „How it’s measured”).
- Słownik zamian (jedno źródło prawdy, plik `apps/web/src/lib/copy.ts` lub dokument w `docs/design/copy.md`) używany
  także w P4b.
- Puste stany z jedną jasną akcją („No analyses yet. Add a photo”), bez żargonu.

**Pliki:** `pages/Settings.tsx` (rozbić), `pages/Library.tsx` (rozbić), nowe `pages/settings/`, `pages/library/`,
testy renderowania (`render.test.tsx`), `docs/design/copy.md`.

**Kryteria ukończenia:** żadna etykieta widoczna poza Advanced nie zawiera: „env”, „FACELAB_”, „base URL”, „token”,
„landmark id”, „expression” (test przeszukujący renderowany tekst domyślnego widoku); wszystkie funkcje nadal
osiągalne (ścieżki do Advanced); `views.e2e.ts` zielone; zrzuty Settings i Library przed/po; żaden plik > 400 linii.

**Zależności:** P0 (kontrolki), częściowo P2 (sekcja danych — wykonać razem lub zostawić miejsce). **Rozmiar:** M.

---

## P4b. Scoring, AI, Report: zrozumiałe i dokończone (L)

**Cel:** każdy z tych ekranów odpowiada na trzy pytania: *co to jest, co z tego wynika, co zrobić dalej*. AI nie
jest warunkiem.

**Zakres**
- **Wynik (Results/ScoreCards/Overview)**: jedna główna liczba z krótkim „What this means” i przedziałem; druga
  (indeks harmonii) opisana jako „geometria twarzy”, bez konkurowania. Zdanie o niepewności i o tym, że to ocena
  estetyczna, nie medyczna; ton bez blackpillowego języka (zasada marki). Jeśli analiza jest „partial”, baner „Add
  the side photo to improve accuracy” z przyciskiem.
- **Scoring**: domyślny widok to *Summary* (wynik, 3 najmocniejsze, 3 najsłabsze cechy, co brakuje, jedna rekomendowana
  akcja). Pillars, Regions, Layer blend, Engine settings, „How this number was produced”, snapshoty profilu →
  zakładka/sekcja **Details** i **Advanced**, ze słownikiem z P4a (np. Pillars → „Categories”, Regions → „Face areas”).
  Zachować wszystkie obecne funkcje i testy golden (`score-golden*`) bez zmian liczb.
- **AI**: na górze zdanie „AI is optional. Your score, plan and report work without it.” Gdy brak dostawcy lub API
  niedostępne (wdrożenie Vercel nie wystawia `/api`): jedna karta „AI is off” z krótkim wyjaśnieniem i linkiem do
  Settings → Advanced, zamiast formularzy. „Task routing” i modele w Advanced. Stan błędu zamiast pustej strony.
  Wyjaśnienia AI oznaczone odznaką „AI”, z informacją, że mogą się mylić.
- **Report**: czytelna struktura (podsumowanie, mocne/słabe strony, co mierzono, co brakuje, zalecane kroki),
  wyraźna informacja przy wyniku niepełnym, przycisk „Save as PDF” z podpowiedzią (to drukowanie z przeglądarki),
  styl wydruku sprawdzony. Bez nowych zależności na serwerowy PDF.
- Naprawić i opisać wszystko, co w tych trzech ekranach jest niedokończone lub nie działa: lista z P5 „[sprawdzić]”
  jest wejściem; agent zaczyna od 30-minutowego przeklikania każdego ekranu (Playwright, zrzuty) i spisuje
  znalezione usterki na początku opisu PR.

**Pliki:** `pages/analysis/{Scoring,AI,Report,Results,Overview}.tsx`, `components/results/*`,
`components/scoring/*`, `hooks/useAI.ts` (tylko obsługa stanu „niedostępne”), `lib/copy.ts`, testy
`results-model.test.ts`, `render.test.tsx`, nowy test „AI wyłączone”.

**Kryteria ukończenia:** domyślny widok trzech ekranów bez żargonu (test tekstu jak w P4a); ekran AI bez klucza i bez
API pokazuje kartę „AI is off” (test); `score-golden*` i testy domeny bez zmian; zrzuty przed/po; lista znalezionych
i naprawionych usterek w PR.

**Zależności:** P0, P4a (słownik, wzorzec Advanced). **Rozmiar:** L (rozbić na dwa PR, jeśli > ~800 zmienionych linii:
P4b-1 Scoring+Results, P4b-2 AI+Report).

---

## P5. Usterki z audytu i porządek (S/M)

**Zakres**
1. Przeklikać na żywo (build + Playwright, zrzuty) wszystkie widoki: Welcome, NewAnalysis, Editor, Results,
   Features, Plan, Simulate, Compare, History, Profiles, Rate, Account, Settings, Library; spisać usterki oznaczone
   „[sprawdzić]” i inne, naprawić te małe, resztę wypisać w opisie PR jako zgłoszenia na kolejną rundę.
2. U17: pierwszy automatyczny snapshot nowej analizy nie powinien być pusty (zapisać dopiero gdy są punkty lub
   zdarzenie „detection done”); test w `first-snapshot.test.ts`.
3. U18: usunąć lub przepisać `responsive.e2e.ts` (nowa nawigacja); wprowadzić do `views.e2e.ts` sprawdzenie
   przycisku Google i walidacji rejestracji z P1.
4. Plan i Simulate: sprawdzić czy każdy wynik ma zrozumiały tytuł i opis (te same reguły tekstu co P4).
5. `PROJECT_GUIDELINES.md` §15 i `roadmap.md`: skreślić naprawione, dopisać nowe znane braki.

**Kryteria ukończenia:** lista usterek z numerami, każda naprawiona albo świadomie odłożona; testy zielone;
dokumenty zaktualizowane. **Zależności:** P4. **Rozmiar:** S/M.

---

## P6. Lepsze wykrywanie landmarków (M)

**Cel:** mierzalnie lepsze punkty z przodu, bez zmiany silnika scoringu i bez AI chmurowego.

**Najpierw pomiar.** Istnieją zestawy ewaluacyjne (`apps/web/e2e/datasets/`: MUCT, London, `evaluation.ts`) i
badanie `docs/research/real-photo-evaluation.md`. Paczka nie obiecuje wyniku: zaczyna od odtworzenia bazowego
błędu i dopiero wtedy wprowadza zmiany, które go zmniejszają.

**Kandydaci (kolejność prób, każdy włączony tylko jeśli poprawia pomiar):**
1. **Dwuprzebiegowa detekcja**: pierwszy przebieg znajduje twarz, drugi uruchamia detektor na wycięciu twarzy z
   marginesem (większa rozdzielczość twarzy → mniejszy błąd), wynik przeliczony z powrotem do współrzędnych zdjęcia.
2. **Uśrednianie z odbiciem** (test-time augmentation): detekcja na obrazie i jego lustrze, uśrednienie z
   zamianą symetrycznych punktów; tylko dla widoku z przodu.
3. **Wygładzenie punktów na wąskich elementach** (brwi, kąciki): lokalna korekta do krawędzi tam, gdzie istniejąca
   `snapping` ma dane (nie wymyślać nowych heurystyk bez pomiaru).
4. **Wyraźne odrzucanie złych wejść**: przy wielu twarzach / twarzy za małej / za dużej rotacji aplikacja mówi to
   zamiast zwracać złe punkty (współpraca z `PhotoPrep` z P3).
5. Model: sprawdzić, czy dostępny wariant modelu (float32 zamiast float16, `numFaces`, parametry pewności) daje lepszy
   wynik; MediaPipe zostaje przypięty do 0.10.35 (§8.2 guidelines).

**Pliki:** `lib/detection.ts` (podzielić na moduły przy okazji, plik ma 1279 linii), `lib/detectionLog.ts`,
`apps/web/e2e/datasets/*` (uruchamiane lokalnie), `docs/research/landmark-improvement.md` (wynik: tabela błąd przed
i po na każdym kandydacie, decyzja).

**Kryteria ukończenia:** raport z liczbami; włączone tylko te zmiany, które poprawiają błąd na London/MUCT bez
pogorszenia czasu detekcji o więcej niż ~2×; testy jednostkowe `detection*.test.ts` zielone; profil (bok) wciąż
ręczny, napisane to wprost w UI. **Zależności:** brak. **Rozmiar:** M.
*Uwaga: zestawów ewaluacyjnych może brakować w kontenerze; jeśli tak, agent zgłasza to i robi tylko punkt 4 oraz
podział modułu, a pomiary zostają dla Jakuba.*

---

## P7. Odłożone, do pominięcia teraz

| Pozycja | Dlaczego odłożone | Kiedy wrócić |
| --- | --- | --- |
| **Skan 3D i modele 3D** | ścieżka badawcza (etap 6 roadmapy), licencje 3DMM (FLAME niekomercyjny), pomiar dokładności | po P0–P4. Najpierw dwa małe kroki (poniżej) |
| Model punktów profilu (ONNX) | wymaga kilkuset oznaczonych profili za zgodą osób | gdy będą dane z edytora |
| Cechy (skóra, włosy, oczy) modelem wizyjnym | AI opcjonalne, ręczna ocena działa | później, tylko jako dodatek |
| Plan / coach, postęp z przypomnieniami | etap 5, zależy od wiarygodnego wyniku | po kalibracji |
| i18n PL/EN | duży koszt tokenów (teksty w całej aplikacji), zależy od końcowego słownika z P4 | po P4, jeśli Jakub chce |
| Własny SMTP (nazwa nadawcy „FaceLab”) | wymaga domeny i DNS | przy komercjalizacji |
| RODO, 18+, płatności | etap 7 | przed publicznym startem |
| Automatyczna płeć ze zdjęcia | decyzja o modelu i stronniczości | po notatce z P3 |

**Przyszłość: skan 3D i interaktywne modele (tylko plan, nic do wykonania teraz)**
- *3D-0 (S, dokument)*: `docs/research/3d-face.md`: porównanie trzech dróg (siatka MediaPipe 468 punktów z
  głębią, 3DMM dopasowany do zdjęć/filmu, czujnik głębi telefonu), licencje, oczekiwana dokładność, koszt w
  przeglądarce, wniosek co robić pierwsze.
- *3D-1 (M, wizualizacja)*: podgląd 3D siatki z naszymi punktami i liniami w React Three Fiber, obracany myszą lub
  palcem, na ekranie wyniku; wyraźnie oznaczony jako wizualizacja, nie pomiar.
- *3D-2 (L, badania)*: rekonstrukcja z krótkiego filmu dookoła głowy, pomiar błędu względem 2D, dopiero potem
  liczby z 3D w wyniku. Nie planować dokładniej przed 3D-0.

---

## Co musi zrobić Jakub (ręcznie)

Te kroki są poza repozytorium (konto Supabase i Vercel są Twoje). Można je robić równolegle z pracą agentów.

1. **Google (U1):** wykonać kroki z `docs/cloud-setup.md` → „Logowanie przez Google” (około 10 minut: projekt
   Google Cloud, ekran zgody, klucz OAuth, włączenie dostawcy w Supabase, adresy zwrotne). Po P1 przycisk pojawi się
   sam; do czasu P1 ustaw na Vercel `FACELAB_AUTH_GOOGLE=on` i zrób *Redeploy*.
2. **E-mail z Supabase (U3):** po P1 wkleić szablony z `supabase/email-templates/` w Supabase → Authentication →
   Emails (4 szablony) i ustawić tematy według `cloud-setup.md`. Nazwa nadawcy „Supabase Auth” zostanie, dopóki nie
   będzie własnego SMTP.
3. **Migracje:** po P2 uruchomić nową migrację (limity i `delete_my_account`) tą samą drogą co poprzednie (integracja
   GitHub albo SQL Editor, tylko jedna). Jeśli wspólne zbiory (`shared_sets`) nie zostały jeszcze uruchomione,
   zrobić to wcześniej, w kolejności nazw plików.
4. **Retencja wdrożeń Vercel:** jeśli agent nie zdoła przez konektor: Vercel → projekt `facelab` → Settings →
   Build & Deployment → Deployment Retention.
5. **Decyzje, które zadecydujesz po P3 / P4:** czy robić automatyczną podpowiedź płci (notatka w
   `docs/research/sex-detection.md`), czy robić i18n.

## Podsumowanie dla koordynatora (jak delegować)

- Zlecać paczki **po jednej, w kolejności**: P0 → (P1, P2, P4a równolegle, każdy na świeżym `main`) → P3 → P4b → P5.
  P6 w dowolnym momencie jako osobny wątek. Nie uruchamiać więcej niż 3 naraz (P1/P2/P4a dotykają `Account`/`Settings`
  w różnych miejscach, więc przy konflikcie P4a rebasuje po P1 i P2).
- Każdemu agentowi dać: numer paczki z tego pliku, zasady wspólne, wskazanie „zacznij od świeżego `main`”.
- Oszczędność: P0, P1, P2, P4a dają większość widocznej różnicy; P3, P4b następne; P5 i P6 gdy zostanie budżet; P7 nie.
