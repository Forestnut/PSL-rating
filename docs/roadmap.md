# FaceLab — roadmapa

Stan na 2026-12-03. Ta roadmapa zastępuje poprzednią ([`archive/roadmap-2026-11.md`](./archive/roadmap-2026-11.md)),
która opisywała głównie szczegóły techniczne. Ta opisuje produkt: dla kogo, po co i w jakiej kolejności.

Nazwa robocza produktu to **FaceLab** (decyzja z 2026-12-03); repozytorium nazywa się `PSL-rating`, a „PSL” to nazwa
skali wyniku.

## Wizja

**Najbardziej uczciwy i najbardziej konkretny rater twarzy: liczba, której można ufać, i plan, co z nią zrobić.**

Dla kogo: osoby, które chcą poprawić wygląd i rozumieć swój wynik w skali PSL (looksmaxing). Najpierw autor i
znajomi, docelowo produkt komercyjny — każda decyzja techniczna ma to umożliwiać, nawet jeśli dziś tego nie budujemy.

Czym się wyróżniamy:

1. **Wiarygodność** — wynik skalibrowany do prawdziwych ocen, podany z przedziałem i percentylem, a nie liczba z sufitu.
   To jest priorytet numer jeden.
2. **Pokazywanie na twarzy** — każda liczba narysowana na zdjęciu (a w przyszłości na modelu 3D), z formułą,
   uzasadnieniem i źródłem.
3. **Plan** — co konkretnie zmienić i ile to da (mapa dźwigni), potem śledzenie postępu na zdjęciach.
4. **Ton** — konkretny i ludzki, bez blackpillowego języka. Odbiorcy są podatni na obsesję wyglądem; uczciwość to
   też cecha marki.

Pętla produktu: **zdjęcie → wynik → zrozumienie → plan → postęp → kolejne zdjęcie.**

## Zasady, które obowiązują w każdym etapie

- **Wszystko działa bez AI.** Wynik, metryki, kalibracja, mapa dźwigni i plan w wersji podstawowej są liczone
  deterministycznie. Model językowy lub wizyjny to zawsze dodatek, nigdy warunek — bo może się mylić, bo nie każdy ma
  sprzęt na lokalny model (Ollama z modelem 8B działa wolno nawet na RTX 3060), i bo na razie nie płacimy za API.
- **AI gotowe na przyszłość.** Warstwa dostawców (Ollama, darmowe limity, Claude, OpenAI, Mistral, dowolny serwer
  zgodny z OpenAI) już istnieje; dodanie płatnego klucza ma być zmianą konfiguracji, nie kodu.
- **Za darmo, ale gotowe do skalowania.** Hosting na darmowych planach; architektura (konta, chmura, płatności)
  przygotowana tak, by komercjalizacja nie wymagała przepisywania.
- **Dokumentacja pisana po ludzku.** Krótko, aktualnie, bez dzienników przebiegów. Opis eksperymentu trafia do
  `docs/research/`, propozycja do `docs/design/`.

## Stan wyjściowy (krótko)

- Mocny rdzeń: czysta domena w TypeScript, 51 punktów, 91 metryk, konfigurowalne profile, własny język formuł,
  978 testów jednostkowych, ~200 testów przeglądarkowych, dokładny edytor punktów.
- Słabe strony: wynik nieskalibrowany (zawyżony), profil twarzy nie wykrywa się automatycznie, 32 cechy wymagają
  ręcznej oceny, interfejs nieczytelny i w stylu panelu admina, brak CI, lintera i ochrony gałęzi `main`, `/api/ai/*`
  bez autoryzacji.
- Szczegóły: [`../README.md`](../README.md) i sekcja *Known gaps* w [`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md).

## Decyzja o stacku (2026-12-03)

Aplikacja jest w praktyce aplikacją przeglądarkową (SPA): dane w IndexedDB, MediaPipe w WASM, wszystkie strony to
komponenty klienckie. Next.js służy tylko do routingu i sześciu tras `/api/ai`. Dlatego:

| Część | Teraz | Docelowo | Dlaczego |
| --- | --- | --- | --- |
| Frontend | Next.js 15 (App Router) | **React + Vite + React Router** | Nie używamy niczego, co daje tylko Next.js; Vite jest prostszy do nauki i szybszy. Migracja to głównie podmiana `next/link` i `next/navigation` w ~28 plikach |
| Backend | 6 tras API w Next.js | **NestJS** | Prawdziwy backend od początku: autoryzacja, klucze AI, później konta, baza i kolejki. Dobry projekt do nauki NestJS |
| Domena | `src/domain` | **`packages/domain`** | Ten sam kod liczy wynik w przeglądarce i na serwerze |
| ML | — | **Python** (`services/ml`) od etapu 3 | Kalibracja i model profilu |
| Repo | jeden pakiet | **monorepo** (pnpm workspaces) | `apps/web`, `apps/api`, `packages/domain`, później `services/ml` |

## Etapy

Każdy etap ma cel i kryterium zakończenia. Czasy zakładają pracę po godzinach i są orientacyjne.

| Etap | Cel | Kryterium zakończenia | Orientacyjnie |
| --- | --- | --- | --- |
| 0. Fundament | Profesjonalne repo i docelowy stack | CI zielone na `main` z ochroną gałęzi; web (Vite) + api (NestJS) w monorepo; `/api/ai` za autoryzacją | 2–3 tygodnie |
| 1. Wiarygodny wynik | PSL, który coś znaczy | Korelacja wyniku z ocenami ludzi zmierzona na zbiorze walidacyjnym i opisana w `docs/research/` | 3–5 tygodni |
| 2. Nowy wygląd i główny flow | Czytelny, nowoczesny produkt | Znajomy bez instrukcji dochodzi od otwarcia do wyniku w < 2 min (test na 3 osobach) | 4–6 tygodni |
| 3. Automatyzacja analizy | Pełna analiza bez klikania | Typowa analiza (przód + profil) ma ≥ 85 % pokrycia modelu bez ręcznej pracy i bez AI | 4–8 tygodni |
| 4. Dla znajomych | Konta, chmura, porównania, wdrożenie | 5–10 znajomych używa aplikacji przez miesiąc | 4–6 tygodni |
| 5. Społeczność i coach | Powód, żeby wracać | Plan poprawy, postęp, porównania z profilami referencyjnymi i forum używane przez aktywne osoby | otwarte |
| 6. Twarz 3D | Skan 3D z adnotacjami | Prototyp: model 3D twarzy ze zdjęć / filmu z punktami i liniami; zmierzona dokładność | otwarte, ścieżka badawcza |
| 7. Przygotowanie komercyjne | Gotowość prawna i biznesowa | Zgodność z RODO potwierdzona, płatności, strona produktu | otwarte |

### Etap 0 — Fundament

- [ ] Ochrona gałęzi `main`: zmiany tylko przez PR, wymagane zielone CI.
- [ ] CI w GitHub Actions: typecheck, testy jednostkowe, build przy każdym PR.
- [ ] ESLint (flat config, `typescript-eslint`, `react-hooks`) i Prettier.
- [ ] Monorepo (pnpm workspaces): `packages/domain` wydzielone z `src/domain` bez zmian w logice.
- [ ] `apps/web`: migracja z Next.js na Vite + React Router (te same strony i komponenty).
- [ ] `apps/api`: NestJS przejmuje trasy `/api/ai/*` (dostawcy, klucze, czat, interpretacja, cechy) z autoryzacją
      (na start: hasło z `.env`) i listą dozwolonych adresów dostawców.
- [ ] Rozbić `store/analysis.ts` (~1700 linii) i stronę edytora (~1360 linii) na mniejsze moduły.
- [ ] Wprowadzić zatwierdzone decyzje scoringu (zob. [`decisions-before-release.md`](./decisions-before-release.md),
      zatwierdzone 2026-12-03) — jako silnik 0.6.0 z nowym złotym rekordem.
- [ ] Poprawić drobne błędy UI: toast po utworzeniu analizy, nakładające się etykiety na twarzy, „Low confidence: 0”.

**Zamrażamy** (nie rozwijamy dalej, ale nie usuwamy): ochronę dwóch kart, dziennik odzyskiwania, eksperymenty z
widocznością punktów z siatki MediaPipe, kalibrację pozy na skanie 3D.

### Etap 1 — Wiarygodny wynik

Dziś metryka w zakresie referencyjnym dostaje 100, a średnia 0–100 przechodzi liniowo na skalę 1–10. Wyrenderowana
głowa testowa ma 7.38 „High” — w kulturze PSL to okolice modela.

- [~] Dwie liczby: **Indeks harmonii** (obecny, geometryczny, w pełni wyjaśnialny) i **PSL** (skalibrowany do ocen
      ludzi). Obie widoczne, z jasnym opisem różnicy. *Jest: szacowana ocena ludzi (1–7) obok wskaźnika. Brakuje:
      przeliczenia na skalę PSL — czeka na więcej danych (raport: `docs/research/stage1-report.md`).*
- [x] Gładka krzywa wokół optimum zamiast „płaskowyżu 100” (silnik 0.7.0, 2026-12-04).
- [ ] Normy osobno dla płci (potrzebują źródeł; dziś część metryk ma `bySex`).
- [x] Zbiór kalibracyjny: London Set (CC BY 4.0, 102 twarze; SCUT-FBP5500 i MEBeauty odpadły przez licencję) oraz
      własny: ekran „Rate faces” (konto, zgoda osoby na zdjęciu, pary, ranking Bradleya–Terry’ego). *Własnych danych
      jeszcze nie ma — trzeba je zebrać.*
- [x] Kalibracja w Pythonie (klasyczna regresja, bez LLM, działa offline), wynik eksportowany do `packages/domain`
      jako dane (`services/ml`, `calibration-london.json`).
- [x] Wynik jako **przedział + percentyl** („5.2, przedział 4.8–5.6, lepiej niż 64 % mężczyzn w zbiorze”). *Jest dla
      szacowanej oceny ludzi: zakres 80% i percentyl wśród tej samej płci (porównanie predykcji z predykcjami).*

### Etap 2 — Nowy wygląd i główny flow

Obecny interfejs jest nieczytelny i wygląda jak panel admina. Kierunek: nowoczesny, czysty, „w stylu Apple”, z
inspiracją FaceIQ Labs, ale z własnym charakterem.

- [ ] 2–3 kierunki wizualne jako makiety kluczowych ekranów (jeden z nich czysty, jasny „Apple-like”); wybór jednego.
- [ ] Design system: tokeny, typografia (tekst min. 15–16 px), komponenty na Radix/shadcn, animacje przez Motion.
- [ ] **Prowadzone zdjęcie lub krótki film z kamery**: na żywo obrót głowy, światło, odległość i ostrość; zdjęcie
      robi się samo, gdy wszystko jest w normie. Film daje kilka ujęć i jest wstępem do 3D (etap 6).
- [ ] **Ekran wyniku**: wynik z przedziałem, mocne i słabe strony, twarz z punktami, liniami i uzasadnieniem każdej
      liczby, animowane odsłanianie.
- [ ] Szczegół metryki: konstrukcja na zdjęciu, co oznacza wartość, co ją zmienia.
- [ ] Dwa tryby: **Wynik** (prosty, mobile-first) i **Pracownia** (obecny edytor i tabele dla zaawansowanych).
- [ ] Prosta nawigacja: Harmony / Angularity / Dimorphism jako sekcje jednej strony wyniku.
- [ ] i18n (PL + EN); test na prawdziwym telefonie ([`phone-test-checklist.md`](./phone-test-checklist.md)).

### Etap 3 — Automatyzacja analizy

- [ ] **Model punktów profilu**: eksport anotacji z edytora, kilkaset oznaczonych profili (za zgodą osób na
      zdjęciach), mały model w Pythonie (PyTorch) → ONNX → w przeglądarce (`onnxruntime-web`). Bez AI w chmurze.
- [ ] **Cechy (skóra, włosy, oczy…)**: domyślnie szybka ręczna ocena z przykładami; opcjonalnie model wizyjny, gdy
      jest dostępny (lokalny lub z API), z oznaczeniem „AI”.
- [ ] **Mapa dźwigni („co da najwięcej”)**: deterministyczne „co jeśli” na silniku scoringu.
- [ ] Ewaluacja na zbiorze z prawdziwymi zasłonięciami (COFW) i zdjęciach z telefonu.

### Etap 4 — Dla znajomych (chmura i wdrożenie)

- [ ] PostgreSQL (Prisma lub Drizzle) w NestJS, zdjęcia w magazynie S3-zgodnym, szyfrowane; konta i zaproszenia.
- [ ] Nowy adapter persystencji zamiast IndexedDB (granica `persistence` jest na to gotowa); import kopii JSON.
- [ ] Prywatne grupy znajomych, porównania, karta wyniku do udostępnienia.
- [ ] Wdrożenie na darmowych planach (np. frontend na Cloudflare Pages lub Vercel, baza na Neon lub Supabase, API na
      darmowym planie hostingu kontenerów) — konkretny wybór przy starcie etapu, bo darmowe plany często się zmieniają.

### Etap 5 — Społeczność i coach

- [ ] Plan poprawy: wersja podstawowa z reguł (bez AI), opcjonalnie rozwinięta przez LLM na podstawie policzonych
      liczb. Softmaxxing; zabiegi tylko informacyjnie.
- [ ] Postęp: protokół zdjęć, oś czasu, przed/po z suwakiem, przypomnienia.
- [ ] **Profile referencyjne** (np. celebryci) tworzone przez nas, do porównania metryk. Prywatnie bez ograniczeń;
      przed publicznym udostępnieniem trzeba rozwiązać prawa do wizerunku i zdjęć (np. pokazywać tylko metryki).
- [ ] **Forum / społeczność** wokół analiz i postępów, z moderacją i bramką 18+.

### Etap 6 — Twarz 3D (ścieżka badawcza)

Cel: model 3D twarzy z adnotacjami — punkty, linie i uzasadnienia na obracanym modelu na stronie.

- [ ] Szybka wygrana już po etapie 2: podgląd 3D siatki MediaPipe (468 punktów ma głębokość) z naszymi punktami
      i liniami, w React Three Fiber. To wizualizacja, nie pomiar.
- [ ] Rekonstrukcja ze zdjęć lub filmu: dopasowanie modelu morfometrycznego twarzy (3DMM) albo fotogrametria z
      filmu dookoła głowy; ewentualnie czujnik głębi telefonu (np. TrueDepth).
- [ ] Zmierzyć dokładność względem pomiarów 2D, zanim liczby z 3D trafią do wyniku. Uwaga: popularne modele 3DMM
      (np. FLAME) mają licencje niekomercyjne — sprawdzić przed wyborem.

### Etap 7 — Przygotowanie komercyjne

- [ ] RODO: zdjęcia i skany twarzy to dane wrażliwe — podstawa prawna, zgoda, usuwanie, retencja, konsultacja prawna.
- [ ] Bramka 18+, regulamin, polityka prywatności, licencje modeli i zbiorów danych do użytku komercyjnego.
- [ ] Płatności (Stripe), limity, płatne funkcje AI na kluczach API, strona produktu, analityka produktowa.

## Mapa technologii i nauki

| Technologia | Gdzie |
| --- | --- |
| TypeScript, React | `apps/web`, `packages/domain` |
| NestJS | `apps/api` od etapu 0 |
| Python | kalibracja (etap 1), model profilu (etap 3), 3D (etap 6) |
| Angular | brak naturalnego miejsca — nie na siłę; ewentualnie osobny panel do anotacji danych |

## Decyzje

| Decyzja | Stan |
| --- | --- |
| Sześć decyzji scoringu i danych | Zatwierdzone 2026-12-03 zgodnie z rekomendacjami (szczegóły w `decisions-before-release.md`) |
| Nazwa | FaceLab na razie wszędzie (2026-12-03) |
| Stack | React + Vite, NestJS, monorepo, Python dla ML (2026-12-03) |
| AI | Zawsze opcjonalne; na razie darmowe limity i Ollama (2026-12-03) |
| Kierunek wizualny | Otwarte — po obejrzeniu 2–3 makiet w etapie 2 |
| Źródło danych kalibracyjnych | Otwarte — publiczny zbiór na start po sprawdzeniu licencji, potem własne porównania |

## Jak utrzymywać ten dokument

Aktualizować przy rozpoczęciu i zakończeniu etapu, nie po każdym commicie. Po zakończeniu etap zwija się do jednej
linii „zrobione” z datą.
