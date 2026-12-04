# Chmura (Supabase) – jak to ustawiamy

Projekt FaceLab leży na koncie Supabase Jakuba (drugie konto). Adres i klucze są **tylko w konfiguracji** (`.env.local`, zmienne `FACELAB_SUPABASE_*`), nigdy w repo. Przeprowadzka na inne konto to zmiana tych dwóch wartości plus ponowne uruchomienie migracji.

## Co jest w bazie (`supabase/migrations/`)

- `photos` – zdjęcie, płeć i zgoda osoby ze zdjęcia. Bez zaznaczonej zgody wiersz nie powstaje.
- `comparisons` – wybór „to zdjęcie wygląda lepiej niż tamto” od jednej osoby.
- Prywatny zasobnik plików `photos`; każdy ma dostęp tylko do folderu o nazwie swojego id.
- Każda tabela ma zabezpieczenie wierszy (RLS): widzisz i zmieniasz tylko swoje. Sprawdzone na lokalnym Postgresie (cudze dane niewidoczne, brak zgody i cudzy folder odrzucane).

## Jak uruchomić migrację

1. Panel projektu → **SQL Editor** → wklej zawartość pliku z `supabase/migrations/` → **Run**. Jeśli integracja z GitHubem jest włączona i wskazuje na katalog `supabase`, zrobi to sama po merge'u.
2. **Authentication → Providers**: zostaw włączone logowanie e-mailem.
3. **Project settings → API**: skopiuj URL i klucz `anon` do `.env.local`. Klucza `service_role` nigdzie nie wklejaj.

## Zasady

- Zdjęcia osób tylko z ich zgodą; usunięcie konta kasuje ich zdjęcia i wybory.
- Darmowy plan: baza 500 MB, pliki 1 GB, projekt bez ruchu przez tydzień jest wstrzymywany (wznowienie ręczne w panelu).
