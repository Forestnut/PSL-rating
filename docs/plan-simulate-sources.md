# Plan i Simulate: źródła do tabeli „co jest zmienne”

Stan: **w większości niezweryfikowane**; dwie prace przeczytane w streszczeniu, patrz „Przeczytane”. To lista tropów znalezionych wyszukiwaniem (6.12.2026), czytałem tylko
tytuły i adresy, nie treść prac. Wartości `reach` w `packages/domain/src/planning/levers.ts` pozostają
ostrożną oceną własną i **nie zostały zmienione na podstawie tych źródeł**. Zanim ktoś napisze „źródło
potwierdza X”, trzeba przeczytać pracę.

## Utrata masy ciała a kontur twarzy i szyi (obszar „leanness”)

- Zmiany morfologii twarzy po dużej utracie masy po operacji bariatrycznej:
  https://cris.maastrichtuniversity.nl/en/publications/morphological-changes-of-the-human-face-after-massive-weight-loss
- Ocena odmłodzenia twarzy po masywnej utracie masy (obiektywne pomiary): https://pubmed.ncbi.nlm.nih.gov/26311559/
- Praca o skutku zmiany masy dla fenotypu czaszkowo-twarzowego:
  https://www.springermedicine.com/obesity/obesity/parsing-the-craniofacial-phenotype-effect-of-weight-change-in-an/21771668
- Do sprawdzenia: skala efektu przy umiarkowanej utracie masy (te prace dotyczą głównie dużych zmian).

## Postawa głowy i szyi, ustawienie głowy a pomiary (obszary „posture”, „photo-capture”)

- Wpływ naturalnej pozycji głowy na pomiary: https://pmc.ncbi.nlm.nih.gov/articles/PMC3941801
- Kąt czaszkowo-szyjny: https://pubmed.ncbi.nlm.nih.gov/15947227/
- Do sprawdzenia: ile stopni pochylenia głowy zmienia asymetrię i proporcje zmierzone ze zdjęcia. To
  najmocniejszy kandydat na ilościowe `reach` dla grupy symetrii.

## Brwi (obszar „brows”)

- Wpływ wysokości brwi i kąta bocznego oka na postrzeganie: https://pure.eur.nl/en/publications/understanding-the-impact-of-eyebrow-and-lateral-canthal-height-on/
- Standardy brwi, kobiety azjatyckie i kaukaskie: https://pure.eur.nl/en/publications/a-gaze-into-the-eyebrow-standards-of-asian-versus-caucasian-women/
- Projekcja brwi a uwaga: https://plasticsurgery.org/news/press-releases/attention-grabbing-eyebrows-may-have-more-to-do-with-projection-than-shape-asps-study-reveals
- Do sprawdzenia: zakresy referencyjne brwi w FaceLab są własne, a prace dotyczą głównie kobiet.

## Nie znalezione

Nie szukałem jeszcze: fryzura i linia włosów, zarost a postrzegany kontur żuchwy, okulary, sen i
opuchlizna okolicy oczu. Nie dodawać ich do planu jako „potwierdzonych”, dopóki nie ma źródeł.

## Przeczytane (streszczenia, 6.12.2026) i co z nich wynika

- Verma i in., przegląd metod rejestracji naturalnej pozycji głowy (PMC3941801): uzasadnia, że pomiary
  powinny się odnosić do naturalnej pozycji głowy, ale **nie podaje liczb** o wpływie pochylenia głowy na
  pomiary twarzy. Wspiera tylko jakościowo wskazówkę „zrób zdjęcie z głową w naturalnej, poziomej pozycji”.
  Nie uzasadnia żadnej wartości `reach`.
- Praca o wyglądzie po masywnej utracie masy (PubMed 26311559): 7 kobiet, po utracie ponad 45 kg, oceny
  wieku ze zdjęć. Dotyczy **postrzeganego wieku**, nie konturu żuchwy ani kąta szyjno-bródkowego, i mała
  próba. **Nie uzasadnia** żadnej wartości `reach` dla „leanness”.

Wniosek: tabela `LEVER_RULES` nadal nie ma ilościowego oparcia w literaturze. Zostaje oznaczona jako
ostrożna ocena własna, a ekran Plan mówi o wielkości efektu, nie o prognozie.
