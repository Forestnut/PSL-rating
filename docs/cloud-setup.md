# Chmura (Supabase) – jak to ustawiamy

## Automatyczne migracje bazy

Migracje w `supabase/migrations/` uruchamia teraz GitHub Actions (`.github/workflows/supabase-migrations.yml`). Przed wdrożeniem workflow wykonuje `supabase/tests/run.sh`, w tym drugi przebieg wszystkich migracji, który sprawdza ich idempotencję. Push zmian migracji na `main` wdraża je przez Supabase CLI. Ręczne uruchomienie z `dry_run=true` tylko pokazuje plan; ustaw `dry_run=false` dopiero po sprawdzeniu podsumowania.

Przy pierwszym podłączeniu istniejącej bazy może być konieczna jednorazowa naprawa historii migracji. Postępuj według [instrukcji konfiguracji migracji](migrations-setup.md). Nie wklejaj ponownie do SQL Editora migracji, która już się wykonała — może to wywołać `42P07`.

Aktualna polityka nagłówków zezwala na kamerę na tej samej domenie (`camera=(self)`). Nie dodawaj kluczy Supabase ani haseł do repozytorium.

Projekt FaceLab leży na koncie Supabase Jakuba (drugie konto). Adres i klucze są **tylko w konfiguracji** (`.env.local`, zmienne `FACELAB_SUPABASE_*`), nigdy w repo. Przeprowadzka na inne konto to zmiana tych dwóch wartości plus ponowne uruchomienie migracji.

## Co jest w bazie (`supabase/migrations/`)

- `photos` – zdjęcie, płeć i zgoda osoby ze zdjęcia. Bez zaznaczonej zgody wiersz nie powstaje.
- `comparisons` – wybór „to zdjęcie wygląda lepiej niż tamto” od jednej osoby.
- Prywatny zasobnik plików `photos`; każdy ma dostęp tylko do folderu o nazwie swojego id.
- Każda tabela ma zabezpieczenie wierszy (RLS): widzisz i zmieniasz tylko swoje. Sprawdzone na lokalnym Postgresie (cudze dane niewidoczne, brak zgody i cudzy folder odrzucane).

### Oszczędzanie miejsca (migracja `20261207000000_limits_and_account_deletion.sql`)

- Limity na konto w bazie: do 60 zdjęć i 5000 głosów (przekroczenie daje czytelny błąd), pliki do 1 MB.
- Funkcja `delete_my_account()` pozwala użytkownikowi usunąć własne konto; aplikacja najpierw kasuje jego pliki,
  a zdjęcia i głosy znikają razem z kontem. Bez klucza `service_role` i bez Edge Function.
- Aplikacja wysyła zdjęcia zmniejszone do 1280 px (ok. 150 kB) i miniaturę 480 px (ok. 25 kB, `<id>.thumb.jpg`).
  Starsze zdjęcia bez miniatury nadal działają.
- Migrację uruchamiasz Ty, jedną z dwóch dróg poniżej. Testy: `supabase/tests/run.sh`.

## Jak uruchomić migrację – wybierz tylko jedną drogę

Dwie drogi naraz się gryzą: ręczne uruchomienie nie zapisuje migracji w historii, więc integracja z GitHubem po merge'u próbowałaby ją wykonać drugi raz i wywaliłaby się na `create table`.

- **Droga A (zalecana, projekt jest podpięty do repo):** w ustawieniach integracji GitHub projektu ustaw **Working directory** na `.` (katalog główny repo, bo `supabase/` leży w głównym katalogu) i produkcyjną gałąź `main`. Migracja wykona się po merge'u tego PR-a. Nic nie wklejasz ręcznie.
- **Droga B (gdy integracja jest wyłączona):** panel projektu → **SQL Editor** → wklej `supabase/migrations/20261205000000_comparisons.sql` → **Run**. Tylko raz.

### Jak sprawdzić, że migracja zadziałała

1. W panelu projektu wejdź w **Table Editor**. Powinny być dwie tabele: `photos` i `comparisons`. Jeśli ich nie ma, migracja nie ruszyła.
2. Wejdź w **Storage**. Powinien być zasobnik `photos` z napisem **Private**.
3. Opcjonalnie **Database → Migrations**: widać wpis `20261205000000_comparisons`. Jeśli integracja z GitHubem się nie uruchomiła, zrób Drogę B.

Gałęzie podglądowe („Branching”) wymagają planu Pro i nie są nam potrzebne. Integracja z GitHubem i tak zastosuje migracje na głównym projekcie.

### Dwie wartości do `.env.local`

Skopiuj `.env.example` do `.env.local` (plik nie trafia do gita) i uzupełnij:

| Zmienna | Skąd | Jak wygląda |
|---|---|---|
| `FACELAB_SUPABASE_URL` | `https://` + identyfikator projektu (**Project settings → General → Reference ID**, ten sam jest w adresie panelu) + `.supabase.co`. Strona **Integrations → Data API** pokazuje ten sam adres, ale z końcówką `/rest/v1/`, której nie bierzemy | `https://mvykxkozrvbpammlubxj.supabase.co` |
| `FACELAB_SUPABASE_ANON_KEY` | **Project settings → API Keys → Publishable key** | zaczyna się od `sb_publishable_` |

- **Publishable key** jest zrobiony do przeglądarki: sam nie daje dostępu do cudzych danych, pilnuje tego zabezpieczenie wierszy z migracji.
- **Secret key** (`sb_secret_`) i `service_role` omijają to zabezpieczenie. Nie wklejamy ich do `.env.local`, do repo, do czatu ani do aplikacji.
- Nazwa zmiennej zostaje `..._ANON_KEY`, bo tak nazywał się klucz publiczny wcześniej. Aplikacja przyjmie zarówno nowy klucz publishable, jak i dawny `anon`.

Migracja zawsze ustawia zasobnik `photos` jako prywatny, nawet jeśli taki zasobnik już istniał jako publiczny.

## Zasady

- Zdjęcia osób tylko z ich zgodą.
- Usuwanie konta: Supabase nie usunie użytkownika, który ma pliki w Storage, a skasowanie wiersza w `photos` nie kasuje pliku. Dlatego funkcja „usuń konto” w aplikacji musi najpierw usunąć pliki przez API Storage, a dopiero potem użytkownika (wiersze `photos` i `comparisons` znikną same). Do czasu zrobienia tej funkcji usuwamy je ręcznie w panelu.
- Darmowy plan: baza 500 MB, pliki 1 GB, projekt bez ruchu przez tydzień jest wstrzymywany (wznowienie ręczne w panelu).

## Wspólny zbiór dla kilku kont (jeszcze niewłączony)

Migracja `supabase/migrations/20261206000000_shared_sets.sql` dodaje zbiory, do których zaprasza się znajomych kodem. Nic jej jeszcze nie używa w aplikacji i **nie musisz jej uruchamiać**, dopóki nie powstanie ekran (osobny PR). Zasady:

- Każdy zalogowany może założyć zbiór i zostaje jego właścicielem. Znajomy wpisuje kod zaproszenia (ważny 7 dni, domyślnie do 10 osób).
- Każdy sam decyduje, które **swoje** zdjęcia pokazać w zbiorze. To kliknięcie jest zgodą na pokazanie twarzy członkom tego jednego zbioru i nikomu więcej.
- Głosuje się tylko na zdjęcia z zbioru, nigdy na własną twarz. Głosy widzą członkowie zbioru (potrzebne do rankingu), nikt spoza.
- Kto wychodzi ze zbioru, zabiera z niego swoje zdjęcia. Właściciel zbioru może usunąć członka lub cały zbiór.
- Testy bezpieczeństwa (kto co widzi) uruchamiają się lokalnie i w CI: `supabase/tests/run.sh` (wymaga Postgresa; stawia tymczasową bazę, nic nie dotyka Twojego projektu).

## Logowanie przez Google (kod gotowy, trzeba kilku kliknięć)

Przycisk „Continue with Google” jest **zawsze widoczny** na ekranie Account (gdy Supabase jest skonfigurowany). Dopóki Google nie jest włączony w Supabase (krok 4), kliknięcie pokazuje komunikat „Google sign-in is not set up yet”. Hasło i e-mail działają niezależnie od tego. Przycisk można ukryć zmienną `FACELAB_AUTH_GOOGLE=off`.

Jednorazowo, około 10 minut (to Twoje konta, więc robisz to Ty):

1. **Google Cloud.** Wejdź na <https://console.cloud.google.com>, utwórz projekt (np. `FaceLab`).
2. **Ekran zgody.** *APIs & Services → OAuth consent screen* (w nowym panelu: *Google Auth Platform*): nazwa aplikacji `FaceLab`, Twój e-mail jako kontakt, typ **External**. Zakresy zostaw domyślne (e-mail, profil, openid). Na końcu kliknij **Publish app**. Te zakresy są niewrażliwe, więc nie potrzeba weryfikacji, a bez publikacji logować się mogą tylko dodani ręcznie testerzy.
3. **Klucz OAuth.** *Credentials → Create credentials → OAuth client ID → Web application*.
   - *Authorized JavaScript origins:* `https://facelab-alpha.vercel.app` oraz `http://localhost:3000`.
   - *Authorized redirect URIs:* `https://mvykxkozrvbpammlubxj.supabase.co/auth/v1/callback` (adres projektu Supabase + `/auth/v1/callback`).
   - Zapisz i skopiuj **Client ID** oraz **Client secret**.
4. **Supabase.** Panel projektu → *Authentication → Sign In / Providers → Google* → włącz, wklej Client ID i Client secret → *Save*. Sekret trafia **tylko tutaj**: nie do repo, nie do Vercela, nie do czatu.
5. **Adresy zwrotne.** *Authentication → URL Configuration*: *Site URL* = `https://facelab-alpha.vercel.app`; w *Redirect URLs* dodaj `https://facelab-alpha.vercel.app/account` i `http://localhost:3000/account`.
6. **Vercel.** Nic nie trzeba ustawiać (przycisk jest domyślnie włączony). Zmienna `FACELAB_AUTH_GOOGLE=off` ukryje go.
7. **Test.** Otwórz `/account`, powinien być przycisk Google. Po zalogowaniu zobaczysz swój adres i dopisek „(Google)”.

Jeśli po kliknięciu pojawi się komunikat o „provider is not enabled”, pominięty został krok 4 (albo zapisz nie przeszedł). Jeśli Google zgłasza `redirect_uri_mismatch`, adres z kroku 3 różni się od adresu w Twoim projekcie Supabase (porównaj literka po literce).

### Maile z FaceLab (szablony)

Uczciwie na darmowym planie Supabase Free: w panelu *Authentication → Emails* Supabase wyświetla komunikat **„Set up custom SMTP to edit templates”** — bez własnego serwera SMTP edycja treści szablonów oraz zmiana nadawcy są zablokowane.

- **Bez własnego SMTP (domyślnie):** wbudowane maile **Supabase Auth** (`noreply@mail.app.supabase.io`) działają poprawnie od razu bez żadnej konfiguracji SMTP. Domyślny serwer ma jedynie niski limit (kilka maili na godzinę), więc przy intensywniejszych testach wyłącz „Confirm email” (*Authentication → Sign In / Providers → Email*) albo użyj logowania Google.
- **Z własną domeną i SMTP (np. Resend):** gotowe szablony HTML FaceLab w `supabase/email-templates/` (z tematami w `supabase/email-templates/README.md`) czekają w repo i po podpięciu SMTP (*Authentication → SMTP Settings*) wystarczy je wkleić:
  1. Panel Supabase → *Authentication → Emails* (w nowszych panelach *Email Templates*).
  2. Dla każdego szablonu z tabeli w `supabase/email-templates/README.md`: otwórz go, w polu *Subject* wpisz temat z tabeli, w polu treści wklej całą zawartość pliku `.html` (tryb *Source*), *Save*.
  3. Test: *Create account* z nowym adresem na `/account` i sprawdź, czy mail ma nagłówek „FaceLab” i niebieski przycisk.

### Reset hasła i potwierdzenie e-maila

- „Forgot password” wysyła link; po jego otwarciu aplikacja pokazuje formularz nowego hasła.
- Wiadomości wysyła domyślny serwer Supabase. Ma niski limit (kilka maili na godzinę); przy większym ruchu trzeba własnego SMTP (*Authentication → SMTP Settings*). Dla Ciebie i kilku znajomych wystarczy.
