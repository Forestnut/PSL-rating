# PSL Rating — roadmapa

Stan na 2026-12-02. Ta roadmapa zastępuje poprzednią ([`archive/roadmap-2026-11.md`](./archive/roadmap-2026-11.md)),
która opisywała głównie szczegóły techniczne. Ta opisuje produkt: dla kogo, po co i w jakiej kolejności.

## Wizja

**Najbardziej uczciwy i najbardziej konkretny rater twarzy: liczba, której można ufać, i plan, co z nią zrobić.**

Dla kogo: osoby, które chcą poprawić wygląd i rozumieć swój wynik w skali PSL (looksmaxing). Najpierw autor i
znajomi, docelowo produkt komercyjny.

Czym się wyróżniamy:

1. **Wiarygodność** — wynik skalibrowany do prawdziwych ocen, podany z przedziałem i percentylem, a nie liczba z sufitu.
2. **Przejrzystość** — każda liczba narysowana na twarzy, z formułą i źródłem. To już działa i jest naszą przewagą.
3. **Plan** — co konkretnie zmienić i ile to da (mapa dźwigni), potem śledzenie postępu na zdjęciach.
4. **Ton** — konkretny i ludzki, bez blackpillowego języka. Odbiorcy są podatni na obsesję wyglądem; uczciwość to
   też cecha marki.

Pętla produktu: **zdjęcie → wynik → zrozumienie → plan → postęp → kolejne zdjęcie.** Dziś dobrze działa tylko
„zrozumienie”.

## Stan wyjściowy (krótko)

- Mocny rdzeń: czysta domena w TypeScript, 51 punktów, 91 metryk, konfigurowalne profile, własny język formuł,
  978 testów jednostkowych, ~200 testów przeglądarkowych, dokładny edytor punktów.
- Słabe strony: wynik nieskalibrowany (zawyżony), profil twarzy nie wykrywa się automatycznie, 32 cechy wymagają
  ręcznej oceny, interfejs w stylu „ciemny dashboard generowany przez AI”, brak CI i lintera, `/api/ai/*` bez
  autoryzacji.
- Szczegóły: [`../README.md`](../README.md) i sekcja *Known gaps* w [`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md).

## Etapy

Każdy etap ma cel i kryterium zakończenia. Kolejność wynika z zależności: nie ma sensu ładnie pokazywać wyniku, któremu
nie można ufać, ani budować chmury dla produktu, którego flow jeszcze się zmienia.

| Etap | Cel | Kryterium zakończenia | Orientacyjnie |
| --- | --- | --- | --- |
| 0. Porządki | Bezpieczna baza do dalszej pracy | Zielone CI, lint działa, `/api/ai` zabezpieczone, 0 otwartych decyzji | 1–2 tygodnie |
| 1. Wiarygodny wynik | PSL, który coś znaczy | Korelacja wyniku z ocenami ludzi zmierzona na zbiorze walidacyjnym i opisana w `docs/research/` | 3–5 tygodni |
| 2. Tożsamość i główny flow | Produkt, który wygląda na przemyślany | Znajomy bez instrukcji dochodzi od otwarcia do wyniku w < 2 min (test na 3 osobach) | 4–6 tygodni |
| 3. Automatyzacja analizy | Pełna analiza bez klikania | Typowa analiza (przód + profil) ma ≥ 85 % pokrycia modelu bez ręcznej pracy | 4–8 tygodni |
| 4. Dla znajomych | Konta, chmura, porównania | 5–10 znajomych używa aplikacji przez miesiąc | 4–6 tygodni |
| 5. Coach i postęp | Powód, żeby wracać | Plan poprawy i oś postępu używane przez większość aktywnych osób | otwarte |
| 6. Przygotowanie komercyjne | Gotowość prawna i biznesowa | Zgodność z RODO potwierdzona, płatności, strona produktu | otwarte |

Czasy zakładają pracę po godzinach i są orientacyjne.

### Etap 0 — Porządki i bezpieczeństwo

- [ ] CI w GitHub Actions: `npm run typecheck`, `npm test`, `npm run build` przy każdym pushu i PR.
- [ ] ESLint (flat config, `typescript-eslint`, `eslint-plugin-react-hooks`) i Prettier; włączyć lint w buildzie.
- [ ] Zabezpieczyć `/api/ai/*`: hasło lub sesja (middleware Next.js) i lista dozwolonych `baseUrl`. Warunek każdego
      wdrożenia poza `localhost`.
- [ ] Rozbić `src/store/analysis.ts` (~1700 linii) i stronę edytora (~1360 linii) na mniejsze moduły — bez zmiany
      zachowania, testy jako siatka bezpieczeństwa.
- [ ] Zamknąć sześć decyzji z [`decisions-before-release.md`](./decisions-before-release.md). Rekomendacje: D2 → wariant
      D z C jako domyślnym; D5 → F; nagłówek wyniku → P1 + P2 (podstawa wyniku i przedział); pierwszy snapshot → po
      pierwszej udanej detekcji; widoczność → nie budować testu siatki, postawić na model profilu (etap 3); zbiory →
      MUCT tylko jako historyczny pomiar, COFW pobrać.
- [ ] Poprawić drobne błędy widoczne w UI: toast „Analysis created” każe uruchomić detekcję, która już się wykonała,
      i zasłania listę; etykiety wartości nakładają się na twarzy; „Low confidence: 0” jest zawsze zerem.
- [ ] Decyzje produktowe: nazwa (FaceLab czy PSL Rating czy nowa), język interfejsu (proponuję PL + EN od etapu 2).

**Zamrażamy** (nie rozwijamy dalej, ale nie usuwamy): ochronę dwóch kart, dziennik odzyskiwania, eksperymenty z
widocznością punktów z siatki MediaPipe, kalibrację pozy na skanie 3D. To dobrze zrobione rzeczy, ale nie przybliżają
produktu do użytkownika, a po przejściu na serwer (etap 4) część z nich się uprości.

### Etap 1 — Wiarygodny wynik

Dziś metryka w zakresie referencyjnym dostaje 100, a średnia 0–100 przechodzi liniowo na skalę 1–10. Wyrenderowana
głowa testowa ma 7.38 „High” — w kulturze PSL to okolice modela.

- [ ] Rozdzielić dwie liczby: **Indeks harmonii** (obecny, geometryczny, w pełni wyjaśnialny) i **PSL** (skalibrowany do
      ocen ludzi). Obie widoczne, z jasnym opisem różnicy.
- [ ] Zastąpić „płaskowyż 100” w zakresie gładką krzywą wokół optimum; normy osobno dla płci.
- [ ] Zbiór kalibracyjny. Opcja A: publiczny zbiór ocen atrakcyjności (np. SCUT-FBP5500, MEBeauty) — najpierw sprawdzić
      licencję, szczególnie pod kątem użycia komercyjnego. Opcja B: własny — znajomi porównują pary twarzy, ranking
      liczony modelem Bradleya–Terry’ego / Elo. Najlepiej A do startu, B do rozwoju.
- [ ] Model kalibracji w Pythonie (`services/ml` albo na start `research/` z notebookiem): regresja z wektora metryk na
      ocenę, walidacja krzyżowa, eksport tabel do `src/domain` jako dane, nie kod.
- [ ] Wynik pokazywany jako **przedział + percentyl** („5.2, przedział 4.8–5.6, lepiej niż 64 % mężczyzn w zbiorze”).
- [ ] Nowy złoty rekord wyników (engine 0.6.0) obok `tests/golden/scores-0.5.1.json`; snapshoty zachowują stare wyniki.

### Etap 2 — Tożsamość wizualna i główny flow

Kierunek do akceptacji: **„atlas anatomiczny”** — twarz jako bohater, geometria rysowana na niej jak na planszy
anatomicznej, duże spokojne liczby, ciepły grafit i „papier” zamiast cyjanu na czerni, jeden akcent (czerwień ołówka
kreślarskiego), szeryf do nagłówków i wyniku, tekst min. 15–16 px.

- [ ] 2–3 makiety kluczowych ekranów w różnych kierunkach; wybór jednego.
- [ ] Tokeny i komponenty: Tailwind + Radix/shadcn (dostępność), animacje przez Motion z `prefers-reduced-motion`.
- [ ] **Prowadzone zdjęcie z kamery**: MediaPipe na żywo mierzy obrót głowy, światło, odległość i ostrość; zdjęcie robi
      się samo, gdy wszystko jest w normie. Lepsze dane wejściowe to lepszy wynik.
- [ ] **Ekran wyniku**: wynik z przedziałem, 3 mocne i 3 słabe strony, twarz z adnotacjami, animowane odsłanianie.
- [ ] Szczegół metryki: konstrukcja na zdjęciu, co oznacza wartość, co ją zmienia.
- [ ] Dwa tryby: **Wynik** (prosty, mobile-first) i **Pracownia** (obecny edytor i tabele dla zaawansowanych).
- [ ] Uprościć nawigację: Harmony / Angularity / Dimorphism jako sekcje jednej strony wyniku; FaceGPT jako „zapytaj o
      tę metrykę” w kontekście, a nie osobny ekran.
- [ ] i18n (PL + EN); zastrzeżenia w jednym miejscu i przy liczbach, których dotyczą.
- [ ] Test na prawdziwym telefonie ([`phone-test-checklist.md`](./phone-test-checklist.md)).

### Etap 3 — Automatyzacja analizy

- [ ] **Model punktów profilu.** Edytor już pozwala stawiać punkty ręcznie — dodać eksport anotacji (JSON / COCO).
      Oznaczyć kilkaset profili (zgoda osób na zdjęciach!), wytrenować mały model w Pythonie (PyTorch), wyeksportować do
      ONNX i uruchamiać w przeglądarce (`onnxruntime-web`). Ewaluacja tym samym narzędziem co `npm run test:photos`.
- [ ] **Oceny cech przez model wizyjny** ze strukturalnym wyjściem (zod), małym zestawem testowym i oznaczeniem „AI”.
      Infrastruktura (dostawcy, zgoda, schemat) już istnieje.
- [ ] **Mapa dźwigni („co da najwięcej”)**: deterministyczne „co jeśli” na silniku scoringu — przesuwamy punkty w
      realistycznym zakresie zmiany i liczymy zysk wyniku. Bez AI, wyjaśnialne, trudne do skopiowania.
- [ ] Ocena ewaluacji na zbiorze z prawdziwymi zasłonięciami (COFW) i zdjęciami z telefonu.

### Etap 4 — Dla znajomych (chmura)

- [ ] Monorepo (pnpm workspaces + Turborepo): `apps/web` (obecna aplikacja), `apps/api` (NestJS), `packages/domain`
      (wydzielone `src/domain`), później `services/ml` (Python, FastAPI).
- [ ] PostgreSQL (Prisma lub Drizzle), zdjęcia w S3 / Cloudflare R2, szyfrowane; konta (e-mail + OAuth), zaproszenia.
- [ ] Nowy adapter persystencji w miejsce IndexedDB (granica `src/lib/persistence` jest na to przygotowana); import
      istniejących kopii zapasowych JSON.
- [ ] Prywatne grupy znajomych, porównania, karta wyniku do udostępnienia.
- [ ] Wdrożenie: web na Vercel, API i ML na Railway lub Fly.io; monitoring błędów.

### Etap 5 — Coach i postęp

- [ ] Plan poprawy generowany przez LLM wyłącznie na podstawie policzonych liczb: softmaxxing (skóra, włosy, brwi,
      tkanka tłuszczowa, zarost, okulary); zabiegi tylko informacyjnie, z odesłaniem do specjalisty.
- [ ] Protokół zdjęć postępu (te same warunki), oś czasu, porównanie przed/po z suwakiem, przypomnienia.
- [ ] Ewentualnie wizualne symulacje zmian — ostrożnie, z jasnym oznaczeniem, że to wizualizacja.

### Etap 6 — Przygotowanie komercyjne

- [ ] RODO: zdjęcia twarzy i ich analiza to dane wrażliwe — podstawa prawna, zgoda, usuwanie, retencja, konsultacja
      prawna przed startem.
- [ ] Bramka 18+, regulamin, polityka prywatności.
- [ ] Licencje: sprawdzić komercyjne użycie każdego modelu i zbioru danych (wiele zbiorów ocen twarzy jest tylko do
      badań).
- [ ] Płatności (Stripe), limity, strona produktu, analityka produktowa szanująca prywatność.

## Mapa technologii i nauki

| Technologia | Gdzie | Uwagi |
| --- | --- | --- |
| TypeScript, React, Next.js | `apps/web`, `packages/domain` | Rdzeń projektu, zostaje |
| NestJS | `apps/api` (etap 4) | Konta, grupy, przechowywanie, kolejka zadań |
| Python | kalibracja (etap 1), model profilu (etap 3) | FastAPI, PyTorch, ONNX |
| Angular | brak naturalnego miejsca | Nie na siłę. Ewentualnie osobny panel do anotacji danych, jeśli chcesz go ćwiczyć |

## Decyzje, które czekają na właściciela

| Decyzja | Rekomendacja | Blokuje |
| --- | --- | --- |
| Sześć decyzji scoringu i danych | Jak w etapie 0 | Etap 1 |
| Nazwa produktu | Krótka, własna marka; „PSL” jako nazwa skali, nie produktu | Etap 2 |
| Kierunek wizualny | „Atlas anatomiczny” — po obejrzeniu makiet | Etap 2 |
| Źródło danych kalibracyjnych | Publiczny zbiór na start + własne porównania par | Etap 1 |
| Kiedy chmura | Dopiero po etapach 1–2 | Etap 4 |

## Jak utrzymywać ten dokument

Aktualizować przy rozpoczęciu i zakończeniu etapu, nie po każdym commicie. Odhaczone punkty zostają do końca etapu,
potem etap zwija się do jednej linii „zrobione” z datą.
