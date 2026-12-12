# Wystawienie FaceLab w internecie (za darmo)

Cel: wchodzisz na adres w przeglądarce (np. `facelab.vercel.app`), tak jak na `palabrabox.vercel.app`. Bez karty, bez płatności.

## Co jest wystawiane, a co nie

- **Wystawiamy tylko aplikację w przeglądarce** (`apps/web`). To zwykła strona statyczna: Vercel buduje ją z repo i serwuje z CDN.
- **Dane i logowanie** są w Supabase (Twój projekt FaceLab). Przeglądarka rozmawia z nim bezpośrednio, więc osobny serwer nie jest potrzebny.
- **Analiza twarzy** (MediaPipe) działa w przeglądarce użytkownika. Zdjęcia nie wędrują na żaden nasz serwer.
- **API z AI (`apps/api`, NestJS) nie jest wystawiane.** AI jest opcjonalne: bez niego aplikacja działa w całości, a funkcje AI pokazują komunikat, że są niedostępne. Jeśli kiedyś będziesz chciał AI online, API trzeba postawić osobno (osobny PR i decyzja o kosztach).

## Limity darmowych planów (stan na grudzień 2026, sprawdź aktualne na stronach cenników)

- **Vercel Hobby**: za darmo, bez karty; w przybliżeniu 100 GB transferu miesięcznie i limit liczby wdrożeń na dobę. Wystarczy dla Ciebie i znajomych. Ważne: plan Hobby jest **tylko do użytku niekomercyjnego**. Gdy FaceLab stanie się produktem komercyjnym, trzeba przejść na płatny plan albo inny hosting (np. Cloudflare Pages). Aplikacja jest zwykłą statyczną stroną, więc przeprowadzka jest prosta.
- **Repo publiczne** nie jest problemem dla Vercela.
- **Supabase Free**: baza 500 MB, pliki 1 GB, projekt wstrzymywany po tygodniu bez ruchu (wznawia się ręcznie w panelu).

## Co zrobić krok po kroku (robisz to Ty, bo wymaga Twojego logowania)

### 1. Załóż projekt w Vercel

1. Wejdź na <https://vercel.com> i zaloguj się tym samym kontem, na którym masz PalabraBox (wybierz **Continue with GitHub**).
2. Kliknij **Add New… → Project**.
3. Na liście repozytoriów znajdź **Forestnut/PSL-rating** i kliknij **Import**. Jeśli go nie widzisz, kliknij **Adjust GitHub App Permissions** i dodaj to repo.
4. Na ekranie konfiguracji **nic nie zmieniaj w komendach**: plik `vercel.json` w repo już ustawia instalację, budowanie i katalog wynikowy. Framework może pokazać **Vite** albo **Other**, oba są dobre. **Root Directory** zostaw puste (katalog główny).
5. Rozwiń **Environment Variables** i dodaj dwie zmienne (dla wszystkich środowisk, czyli Production, Preview i Development):

   | Nazwa | Wartość |
   |---|---|
   | `FACELAB_SUPABASE_URL` | `https://mvykxkozrvbpammlubxj.supabase.co` |
   | `FACELAB_SUPABASE_ANON_KEY` | Publishable key z Supabase (zaczyna się od `sb_publishable_`) |

   Publishable key weźmiesz w Supabase: projekt FaceLab → **Project settings → API Keys → Publishable key**. **Nigdy** nie wklejaj tu Secret key (`sb_secret_`) ani `service_role`: ten klucz trafiłby do przeglądarki każdego odwiedzającego.
6. Kliknij **Deploy** i poczekaj 1–3 minuty. Dostaniesz adres w stylu `psl-rating.vercel.app`.

Jeśli zmienne dodasz po pierwszym wdrożeniu, kliknij **Deployments → ⋯ przy ostatnim → Redeploy**, bo wartości wchodzą do aplikacji przy budowaniu.

### 2. Wpisz nowy adres w Supabase (inaczej logowanie nie zadziała)

Rejestracja wysyła maila z linkiem potwierdzającym. Supabase wpuści z niego tylko na adresy, które mu wskażesz.

1. Supabase → projekt FaceLab → **Authentication → URL Configuration**.
2. **Site URL**: wpisz adres z Vercela, np. `https://psl-rating.vercel.app`.
3. **Redirect URLs**: dodaj `https://facelab-alpha.vercel.app/**`. Zostaw też `http://localhost:3000/**`, żeby lokalne uruchamianie dalej działało.
4. Zapisz (**Save**).

Adresy podglądowe Vercela (`...-git-nazwa-gałęzi.vercel.app`) nie będą wpuszczane; do codziennego użytku wystarczy adres główny.

### 3. Sprawdź, że działa

1. Otwórz adres z Vercela. Ma się załadować aplikacja.
2. Wejdź w jakąś podstronę i odśwież ją (F5): nie może pokazać błędu 404.
3. Załóż konto na stronie **Account**, kliknij link z maila i zaloguj się.
4. Wgraj zdjęcie. Pierwsze wykrycie twarzy pobiera model MediaPipe z serwerów Google, więc potrwa chwilę.

### Później: własny adres

Domena w stylu `facelab.pl` to koszt, ale **nie jest potrzebna**. Adres `*.vercel.app` jest darmowy. Jeśli chcesz ładniejszą nazwę za darmo: Vercel → projekt → **Settings → Domains** i zmień nazwę projektu (**Settings → General → Project Name**), adres zmieni się razem z nią (potem zaktualizuj adres w Supabase).

## Retencja wdrożeń (żeby stare podglądy nie zajmowały miejsca)

Każdy push tworzy podgląd (preview) i Vercel trzyma je w nieskończoność. Ustaw krótszy czas:

1. **Ręcznie w panelu Vercel (najprościej — ok. 10 sekund):** Vercel → projekt `facelab` → Settings → Build & Deployment → *Deployment Retention*:
   podglądy 1 miesiąc, nieudane 3 dni, anulowane 3 dni. Produkcji nie ruszaj.
2. **Skryptem (`bash`):** `scripts/vercel-retention.sh` wysyła to samo przez API. Domyślnie tylko pokazuje, co wyśle
   (`VERCEL_TEAM_ID=… scripts/vercel-retention.sh`); z `--apply` i `VERCEL_TOKEN` naprawdę zmienia ustawienie.
   To skrypt `bash`, więc na Windowsie trzeba go uruchomić w **Git Bash** lub **WSL** (nie bezpośrednio w PowerShellu, gdzie otworzy się okno edytora albo zawiesi bez powłoki `bash`). Jeśli ustawisz retencję ręcznie w panelu (krok 1), nie musisz go w ogóle odpalać.

Usunięcie wdrożenia jest nieodwracalne, więc nic tu nie dzieje się samo. Wdrożenie produkcyjne i alias
`facelab-alpha` zostają; poprzednie wdrożenie produkcyjne trzeba zostawić do ewentualnego cofnięcia (rollback).

## Jak to działa technicznie (krótko)

- `vercel.json`: budowanie `pnpm --filter @facelab/web build`, wynik w `apps/web/dist`, przekierowanie wszystkich ścieżek na `index.html` (aplikacja ma własny routing), długie cache'owanie plików z `/assets`.
- Zmienne `FACELAB_SUPABASE_*` wchodzą do aplikacji w czasie budowania (patrz `apps/web/vite.config.ts`), tylko te dwie, wybierane po nazwie.
- Każdy merge do `main` wdraża nową wersję automatycznie.
