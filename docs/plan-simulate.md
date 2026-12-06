# Plan i Simulate

Dwie zakładki analizy, oparte na tym samym silniku punktacji co ekran wyniku. Bez AI, bez zdjęć w repo.

**Plan** (`/analysis/:id/plan`) wybiera od 3 do 5 najsłabszych pomiarów, na które da się wpłynąć na co dzień,
i pokazuje, ile byłoby to warte dla wyniku. Pomiary oparte na kości lub chrząstce są wymienione osobno jako
„mostly fixed” i nie dostają żadnej rady ani obietnicy.

**Simulate** (`/analysis/:id/simulate`) daje suwaki „co by było gdyby” w realistycznym zasięgu każdego
pomiaru. Wynik grupy i wynik ogólny przeliczają się na żywo. Nic się nie zapisuje.

## Gdzie jest kod

- `packages/domain/src/planning/levers.ts` — tabela: co jest zmienne, jak daleko realistycznie sięga zmiana
  (`reach`, ułamek szerokości zakresu referencyjnego) i które obszary (grooming, postawa, zdjęcie…) go ruszają.
  Co nie jest na liście, jest traktowane jako stałe: domyślnie niczego nie obiecujemy.
- `packages/domain/src/planning/simulate.ts` — podmienia wartości, ocenia je tą samą krzywą i referencją co
  analiza (`scoreValue`) i woła jedyny silnik `computeScores`. Nie ma tu żadnej własnej reguły punktacji.
- `packages/domain/src/planning/plan.ts` — wybór i kolejność pozycji, cel realistyczny, zysk dla wyniku.
- Testy: `packages/domain/tests/planning.test.ts`.

## Zasady uczciwości

- Zysk to wielkość efektu przy skromnej zmianie, nie prognoza.
- Plan nie wspomina o operacjach, zastrzykach, urządzeniach ani suplementach (test pilnuje słów).
- Każda porada mówi, czy zmienia pomiar, czy tylko sposób, w jaki twarz się czyta (fryzura, okulary).
- Pomiar tak daleko od zakresu, że realistyczna zmiana nie rusza wyniku, nie dostaje suwaka ani pozycji w
  planie.

## Do dopracowania

Tabela `LEVER_RULES` to ręczna, ostrożna ocena, nie wynik badań. Tropy do weryfikacji: `docs/plan-simulate-sources.md`.
