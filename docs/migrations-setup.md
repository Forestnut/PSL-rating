# Konfiguracja wdrażania migracji Supabase / Supabase migration setup

## Polski

Workflow `.github/workflows/supabase-migrations.yml` uruchamia lokalny zestaw testów PostgreSQL, a następnie Supabase CLI. Potrzebne są trzy sekrety repozytorium GitHub (Settings → Secrets and variables → Actions → New repository secret):

1. `SUPABASE_ACCESS_TOKEN` — token dostępu do Supabase.
2. `SUPABASE_PROJECT_ID` — ref projektu FaceLab.
3. `SUPABASE_DB_PASSWORD` — hasło bazy tego projektu.

Wartości pobierz ze swojego konta i panelu Supabase. Nie wysyłaj ich na czacie i nie zapisuj w repozytorium.

### Pierwsze uruchomienie istniejącej bazy

1. Dodaj trzy sekrety powyżej.
2. GitHub → Actions → **Supabase migrations** → **Run workflow**.
3. Zostaw `dry_run=true` i ustaw `repair_legacy=true`. To zapisze jako wykonane starsze migracje `20261205000000`, `20261206000000`, `20261207000000`, które mogły być wcześniej uruchomione ręcznie w SQL Editorze. Sprawdź podsumowanie i upewnij się, że nie ma nieoczekiwanych zmian.
4. Uruchom workflow ponownie z `dry_run=true`, tym razem `repair_legacy=false`. Sprawdź proponowane migracje.
5. Jeśli plan jest prawidłowy, uruchom workflow z `dry_run=false` i `repair_legacy=false`, aby zastosować nowe migracje.
6. Potwierdź zgodność lokalnej i zdalnej historii w **Database → Migrations** w panelu Supabase.

> Nie uruchamiaj `repair_legacy=true` drugi raz bez powodu. Ta opcja wpływa na historię migracji w zdalnej bazie, ale nie wykonuje SQL z tych trzech plików.

Przy kolejnych zmianach workflow uruchomi się automatycznie po merge'u migracji na `main`. Jeśli sekrety nie są skonfigurowane, testy nadal przejdą, a podsumowanie wyjaśni, dlaczego wdrożenie zostało pominięte.

## English

The `.github/workflows/supabase-migrations.yml` workflow runs the local PostgreSQL migration/RLS suite before using the Supabase CLI. Add these repository secrets in GitHub Settings → Secrets and variables → Actions:

1. `SUPABASE_ACCESS_TOKEN` — a Supabase access token.
2. `SUPABASE_PROJECT_ID` — the FaceLab project ref.
3. `SUPABASE_DB_PASSWORD` — the database password for that project.

Get these values from your own Supabase account. Never commit or share them in chat.

### First run for an existing database

1. Add the three secrets.
2. Open GitHub Actions → **Supabase migrations** → **Run workflow**.
3. Keep `dry_run=true` and set `repair_legacy=true`. This marks legacy migrations `20261205000000`, `20261206000000`, and `20261207000000` as applied when they were previously run manually. Review the summary.
4. Run again with `dry_run=true` and `repair_legacy=false` and review the proposed changes.
5. If the plan is correct, run with `dry_run=false` and `repair_legacy=false` to apply new migrations.
6. Confirm the migration history in Supabase **Database → Migrations**.

> Do not use `repair_legacy=true` again without a specific reason. It changes remote migration history; it does not execute SQL from those three files.

Future migration changes merged to `main` run automatically. Without configured secrets, verification still runs and the summary explains that deployment was skipped.
