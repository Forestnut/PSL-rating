# Architektura FaceLab w skrócie

Jedna strona, po ludzku: z czego składa się aplikacja, którędy płyną dane i gdzie czego szukać. Reguły, których nie
wolno łamać (deterministyczna geometria, widoczne pochodzenie liczb, brak wymyślonych danych), są w
[`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md). Plan rozwoju: [`roadmap.md`](./roadmap.md).

## Obraz ogólny

```
 Przeglądarka (apps/web, React + Vite)                         Poza przeglądarką
┌───────────────────────────────────────────────────────┐
│  pages ──► components ──► hooks ──► store ──► lib      │     Supabase (konto Jakuba, opcjonalne)
│                                       │         │      │     ├─ Auth: e-mail + hasło, Google
│                                       ▼         ▼      │     ├─ Postgres: zdjęcia, głosy, zbiory (RLS)
│                              @facelab/domain   IndexedDB│     └─ Storage: prywatny zasobnik zdjęć
│                              (czysta logika)   (dane)  │
│  MediaPipe WASM (detekcja punktów, w przeglądarce)     │     apps/api (NestJS) – tylko AI, tylko lokalnie
└───────────────────────────────────────────────────────┘     └─ klucze dostawców, czat, interpretacje
        hosting: Vercel Hobby (sama aplikacja, statycznie)
```

Najważniejsza zasada: **wszystko, co liczy wynik, działa w przeglądarce i bez sieci.** Zdjęcia analizowane lokalnie
nie opuszczają urządzenia. Chmura (Supabase) jest dodatkiem do kont i oceniania twarzy ze znajomymi; AI jest
dodatkiem do dodatku.

## Kierunek zależności

`domain → lib → store → hooks → components → pages`. Niższa warstwa nie zna wyższej. `@facelab/domain` nie importuje
Reacta ani niczego z przeglądarki, więc ten sam kod może liczyć wynik na serwerze i w testach.

| Miejsce | Co tam jest | Dotykaj, gdy… |
| --- | --- | --- |
| `packages/domain` | geometria, 51 punktów, 91 metryk, silnik scoringu (0.7.0), profile, kalibracja z danych (`calibration-london.json`), Bradley–Terry | zmieniasz sposób liczenia wyniku (zawsze z testami i nowym „złotym rekordem”) |
| `apps/web/src/lib` | IndexedDB i migracje (`persistence/`), autosave, detekcja MediaPipe, obrazy, eksport, ustawienia, klient Supabase (`supabase.ts`, `cloud.ts`, `sets.ts`) | zmieniasz sposób zapisu danych lub rozmowę z chmurą |
| `apps/web/src/store` | stan aplikacji (zustand); jedna ścieżka zapisu analizy | zmieniasz zachowanie analizy, zapisu, konfliktów dwóch kart |
| `apps/web/src/components` | `ui/` (przyciski, pola, szkło), `layout/` (górny pasek, dolna nawigacja), `editor/`, `results/`, `rate/` | budujesz ekran lub element wyglądu |
| `apps/web/src/pages` | jeden plik na ekran; trasy w `router.tsx` (strony ładowane leniwie) | dodajesz ekran |
| `apps/api` | NestJS: `/api/ai/*` za hasłem, klucze dostawców AI, prompty | zmieniasz AI; nie jest wystawiane w internecie |
| `packages/ai` | katalog dostawców i kontrakty zapytań (wspólne dla web i api) | dodajesz dostawcę AI |
| `services/ml` | Python: kalibracja (regresja grzbietowa), eksport modelu do `packages/domain` | zmieniasz kalibrację |
| `supabase/` | migracje SQL (`migrations/`) i testy zabezpieczeń wierszy (`tests/`) | zmieniasz schemat chmury |

## Dane: gdzie leży co

| Dane | Miejsce | Uwagi |
| --- | --- | --- |
| Analizy, zdjęcia analizowane, profile, ustawienia | IndexedDB w przeglądarce | tylko tam; kopia JSON w Ustawieniach; autosave z odzyskiwaniem po awarii, ochrona dwóch kart ([`saving-limits.md`](./saving-limits.md)) |
| Konto, zdjęcia do oceniania, głosy, zbiory | Supabase (Postgres + Storage) | tylko po zalogowaniu i ze zgodą osoby na zdjęciu; zabezpieczenia wierszy (RLS) pilnują, kto co widzi |
| Klucze dostawców AI | `apps/api/.facelab/keys.json` na Twoim komputerze | nigdy w przeglądarce, nigdy w repo |
| Adres i klucz Supabase | zmienne `FACELAB_SUPABASE_*` (Vercel / `.env.local`) | tylko klucz *publishable*; tajnych kluczy aplikacja odmawia przyjęcia (`lib/cloud.ts`) |

Zdjęcia osób nigdy nie trafiają do repozytorium.

## Przepływ analizy

1. **Import** zdjęcia → raport jakości (`lib/image.ts`), zdjęcie do IndexedDB.
2. **Detekcja** MediaPipe (WASM, lokalnie) stawia 45 z 51 punktów na zdjęciu z przodu; profil stawia się ręcznie.
3. **Edytor** poprawia punkty. Każda zmiana idzie jedną ścieżką (`store/analysis.ts` → kolejka zapisu).
4. **Metryki i wynik**: `domain` liczy 91 metryk, potem silnik scoringu wg profilu. Wynik zawsze niesie pokrycie
   modelu, stan każdej danej i źródło.
5. **Migawka** zamraża stan (nie zmienia się już nigdy), z niej biorą się Historia i Porównanie.
6. **Oszacowana ocena ludzi** (1–7) z przedziałem i percentylem: model z kalibracji (`calibration-london.json`),
   pokazywany tylko dla wbudowanego profilu bez ręcznych nadpisań.
7. **AI (opcjonalnie)** tłumaczy już policzone liczby; nigdy ich nie wytwarza.

## Chmura i konta

- Logowanie: Supabase Auth (e-mail i hasło; Google domyślnie widoczny, ukrywa go `FACELAB_AUTH_GOOGLE=off`).
- „Rate faces”: zdjęcia za zgodą, pary, ranking Bradleya–Terry’ego; prywatnie albo we wspólnych zbiorach ze
  znajomymi (kod zaproszenia, zgoda per zbiór).
- Konfiguracja i migracje: [`cloud-setup.md`](./cloud-setup.md). Hosting: [`deploy.md`](./deploy.md).

## Jakość: czym jest to pilnowane

| Co | Jak | Gdzie |
| --- | --- | --- |
| Lint, format, typy, testy jednostkowe, build | GitHub Actions przy każdym PR | `.github/workflows/ci.yml` |
| Zabezpieczenia wierszy w bazie | testy na tymczasowym Postgresie w CI | `supabase/tests/run.sh` |
| Ekrany w przeglądarce (telefon 320–430 px, etykiety, nagłówki, fokus) | Chrome na renderach głowy 3D, uruchamiane ręcznie | `apps/web/e2e/synthetic/views.e2e.ts` ([README](../apps/web/e2e/README.md)) |
| Dokładność detekcji, kalibracja | harnessy badawcze, uruchamiane na komputerze Jakuba | `docs/research/` |

CI nie uruchamia testów przeglądarkowych (są wolne i potrzebują Chrome); po zmianie wyglądu uruchom
`pnpm --filter @facelab/web build && pnpm test:e2e:run -- e2e/synthetic/views.e2e.ts`.
