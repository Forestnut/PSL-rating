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

## Wspólny zbiór dla kilku kont (jeszcze niewłączony)

Migracja `supabase/migrations/20261206000000_shared_sets.sql` dodaje zbiory, do których zaprasza się znajomych kodem. Nic jej jeszcze nie używa w aplikacji i **nie musisz jej uruchamiać**, dopóki nie powstanie ekran (osobny PR). Zasady:

- Każdy zalogowany może założyć zbiór i zostaje jego właścicielem. Znajomy wpisuje kod zaproszenia (ważny 7 dni, domyślnie do 10 osób).
- Każdy sam decyduje, które **swoje** zdjęcia pokazać w zbiorze. To kliknięcie jest zgodą na pokazanie twarzy członkom tego jednego zbioru i nikomu więcej.
- Głosuje się tylko na zdjęcia z zbioru, nigdy na własną twarz. Głosy widzą członkowie zbioru (potrzebne do rankingu), nikt spoza.
- Kto wychodzi ze zbioru, zabiera z niego swoje zdjęcia. Właściciel zbioru może usunąć członka lub cały zbiór.
- Testy bezpieczeństwa (kto co widzi) uruchamiają się lokalnie i w CI: `supabase/tests/run.sh` (wymaga Postgresa; stawia tymczasową bazę, nic nie dotyka Twojego projektu).
