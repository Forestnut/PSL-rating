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

Potem, w obu przypadkach:

1. **Authentication → Providers**: zostaw włączone logowanie e-mailem.
2. **Project settings → API**: skopiuj URL i klucz `anon` do `.env.local`. Klucza `service_role` nigdzie nie wklejaj.

Migracja zawsze ustawia zasobnik `photos` jako prywatny, nawet jeśli taki zasobnik już istniał jako publiczny.

## Zasady

- Zdjęcia osób tylko z ich zgodą.
- Usuwanie konta: Supabase nie usunie użytkownika, który ma pliki w Storage, a skasowanie wiersza w `photos` nie kasuje pliku. Dlatego funkcja „usuń konto” w aplikacji musi najpierw usunąć pliki przez API Storage, a dopiero potem użytkownika (wiersze `photos` i `comparisons` znikną same). Do czasu zrobienia tej funkcji usuwamy je ręcznie w panelu.
- Darmowy plan: baza 500 MB, pliki 1 GB, projekt bez ruchu przez tydzień jest wstrzymywany (wznowienie ręczne w panelu).
