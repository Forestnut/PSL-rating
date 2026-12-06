# Chmura (Supabase) – jak to ustawiamy

Projekt FaceLab leży na koncie Supabase Jakuba (drugie konto). Adres i klucze są **tylko w konfiguracji** (`.env.local`, zmienne `FACELAB_SUPABASE_*`), nigdy w repo. Przeprowadzka na inne konto to zmiana tych dwóch wartości plus ponowne uruchomienie migracji.

## Co jest w bazie (`supabase/migrations/`)

- `photos` – zdjęcie, płeć i zgoda osoby ze zdjęcia. Bez zaznaczonej zgody wiersz nie powstaje.
- `comparisons` – wybór „to zdjęcie wygląda lepiej niż tamto” od jednej osoby.
- Prywatny zasobnik plików `photos`; każdy ma dostęp tylko do folderu o nazwie swojego id.
- Każda tabela ma zabezpieczenie wierszy (RLS): widzisz i zmieniasz tylko swoje. Sprawdzone na lokalnym Postgresie (cudze dane niewidoczne, brak zgody i cudzy folder odrzucane).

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

## Wspólny zbiór dla kilku kont (ekran gotowy, czeka na migrację)

Migracja `supabase/migrations/20261206000000_shared_sets.sql` dodaje zbiory, do których zaprasza się znajomych kodem. Ekran jest w aplikacji: **Rate faces → zakładka „Shared sets”**. Dopóki migracja nie jest uruchomiona, zakładka pokazuje spokojny komunikat „not switched on yet”, a reszta działa jak wcześniej.

Żeby włączyć: uruchom tę migrację **tą samą drogą co pierwszą** (integracja GitHub albo SQL Editor, nigdy obie). Potem:

1. Wejdź na `/rate` → **Shared sets** → **Create a set** (nazwa np. „Znajomi”).
2. W zbiorze: **Create invite code** → skopiuj kod i wyślij znajomemu (komunikator). Kod ważny 7 dni, do 10 osób.
3. Znajomy zakłada konto, wchodzi w **Shared sets → Join with a code** i wkleja kod.
4. Każdy w „Your photographs in this set” zaznacza **swoje** zdjęcia, które chce pokazać w tym zbiorze (to jest jego zgoda, tylko dla tego zbioru).
5. Głosujecie na zdjęcia **innych osób** (na własną twarz nie da się głosować; baza tego pilnuje). Ranking liczy się z głosów wszystkich członków, osobno dla każdej płci.

Zasady (pilnuje je baza, nie tylko ekran):

- Każdy zalogowany może założyć zbiór i zostaje jego właścicielem. Do zbioru wchodzi się tylko kodem.
- Zdjęcie jest widoczne dla członków zbioru tylko dopóki leży w zbiorze. Kto wychodzi ze zbioru, zabiera z niego swoje zdjęcia. Właściciel może usunąć cały zbiór.
- Głosy w zbiorze widzą członkowie (potrzebne do rankingu), nikt spoza. Głosy prywatne (poza zbiorem) są nadal widoczne tylko dla siebie.
- Zakładka „My photographs” po migracji pokazuje wyłącznie Twoje zdjęcia i Twoje prywatne głosy (aplikacja filtruje po właścicielu i po braku zbioru), więc zdjęcia znajomych nie mieszają się z Twoją biblioteką.
- Testy bezpieczeństwa (kto co widzi) uruchamiają się lokalnie i w CI: `supabase/tests/run.sh` (wymaga Postgresa; stawia tymczasową bazę, nic nie dotyka Twojego projektu).
- Ekran był sprawdzony testami jednostkowymi warstwy danych i typami, ale **nie na żywej bazie** (migracja nie była u Ciebie uruchomiona). Po jej uruchomieniu przejdź kroki 1–5 z jednym znajomym i daj znać, co zgrzyta.

## Logowanie przez Google (kod gotowy, trzeba kilku kliknięć)

Aplikacja ma już przycisk „Continue with Google” na ekranie Account, ale **jest ukryty**, dopóki nie włączysz go zmienną `FACELAB_AUTH_GOOGLE=on`. Dzięki temu nikt nie trafi na przycisk, który jeszcze nie działa. Hasło i e-mail działają niezależnie od tego.

Jednorazowo, około 10 minut (to Twoje konta, więc robisz to Ty):

1. **Google Cloud.** Wejdź na <https://console.cloud.google.com>, utwórz projekt (np. `FaceLab`).
2. **Ekran zgody.** *APIs & Services → OAuth consent screen* (w nowym panelu: *Google Auth Platform*): nazwa aplikacji `FaceLab`, Twój e-mail jako kontakt, typ **External**. Zakresy zostaw domyślne (e-mail, profil, openid). Na końcu kliknij **Publish app**. Te zakresy są niewrażliwe, więc nie potrzeba weryfikacji, a bez publikacji logować się mogą tylko dodani ręcznie testerzy.
3. **Klucz OAuth.** *Credentials → Create credentials → OAuth client ID → Web application*.
   - *Authorized JavaScript origins:* `https://facelab-alpha.vercel.app` oraz `http://localhost:3000`.
   - *Authorized redirect URIs:* `https://mvykxkozrvbpammlubxj.supabase.co/auth/v1/callback` (adres projektu Supabase + `/auth/v1/callback`).
   - Zapisz i skopiuj **Client ID** oraz **Client secret**.
4. **Supabase.** Panel projektu → *Authentication → Sign In / Providers → Google* → włącz, wklej Client ID i Client secret → *Save*. Sekret trafia **tylko tutaj**: nie do repo, nie do Vercela, nie do czatu.
5. **Adresy zwrotne.** *Authentication → URL Configuration*: *Site URL* = `https://facelab-alpha.vercel.app`; w *Redirect URLs* dodaj `https://facelab-alpha.vercel.app/account` i `http://localhost:3000/account`.
6. **Vercel.** *Settings → Environment Variables*: `FACELAB_AUTH_GOOGLE` = `on` (Production, Preview, Development) → *Redeploy*. Lokalnie to samo w `.env.local`.
7. **Test.** Otwórz `/account`, powinien być przycisk Google. Po zalogowaniu zobaczysz swój adres i dopisek „(Google)”.

Jeśli po kliknięciu pojawi się komunikat o „provider is not enabled”, pominięty został krok 4 (albo zapisz nie przeszedł). Jeśli Google zgłasza `redirect_uri_mismatch`, adres z kroku 3 różni się od adresu w Twoim projekcie Supabase (porównaj literka po literce).

### Reset hasła i potwierdzenie e-maila

- „Forgot password” wysyła link; po jego otwarciu aplikacja pokazuje formularz nowego hasła.
- Wiadomości wysyła domyślny serwer Supabase. Ma niski limit (kilka maili na godzinę); przy większym ruchu trzeba własnego SMTP (*Authentication → SMTP Settings*). Dla Ciebie i kilku znajomych wystarczy.
