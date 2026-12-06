# Normy profilu bocznego: skąd się biorą

Stan na 2026-12-06. Każdy pomiar profilu w FaceLab ma przedział odniesienia (`reference`) i poziom pewności
(`evidence`). Ten dokument mówi, co z tego sprawdziłem w źródle, a co jest wartością z podręcznika, której
nie sprawdziłem. Niczego tu nie zgaduję bez oznaczenia.

Oznaczenia: **sprawdzone** = wartość widziałem w opublikowanej tabeli (także w jej przedruku w innej pracy);
**z podręcznika** = wartość powszechnie cytowana, ale nie sprawdzona w oryginale; **robocze** = nasza własna
wartość, bez normy w literaturze.

## Co jest sprawdzone

| Źródło | Co dokładnie | Użyte w |
|---|---|---|
| Legan i Burstone 1980, w przedruku tabeli ([Pocket Dentistry](https://pocketdentistry.com/soft-tissue-cephalometric-norms-for-a-north-indian-population-group-using-legan-and-burstone-analysis/)) | wypukłość twarzy 12° ± 4°, kąt nosowo-wargowy 102° ± 8°, kąt dolna twarz–gardło 100° ± 7°, wargi górna 3 ± 1 mm i dolna 2 ± 1 mm przed linią Sn–Pg′, bruzda bródkowo-wargowa 4 ± 2 mm | wypukłość, kąt nosowo-wargowy |
| Badanie bazowe polskiej twarzy w profilu ([Head & Face Medicine 2015](https://head-face-med.biomedcentral.com/articles/10.1186/s13005-015-0065-x/tables/3)), które cytuje normy Björka | kąt nosowo-wargowy 110°, warga górna −4 mm, warga dolna −2 mm względem linii E, kąt H 7–14°, miękkotkankowy kąt twarzy 91° (84–98°) | linia E, kąt nosowo-wargowy, płaszczyzna twarzy |

## Pomiary jeden po drugim

Wartości „w aplikacji” to przedział, w którym wynik jest najlepszy (wynik 100 w środku, 90 na brzegach).

| Pomiar | W aplikacji | Co mówi źródło | Status |
|---|---|---|---|
| Wypukłość twarzy (G–Sn–Pg) | 160–180° | 168° ± 4° (Legan i Burstone) | sprawdzone; od silnika 0.8.0 przedział to 160–176° (środek 168°) |
| Kąt nosowo-czołowy | 115–132° | ok. 115–130° (Powell i Humphreys 1984) | z podręcznika |
| Kąt nosowo-wargowy | 90–110° (kobiety 95–115°) | 102° ± 8° (Legan i Burstone), 110° (Björk) | sprawdzone, zgodne |
| Kąt bródkowo-wargowy | 115–135° | źródła się rozjeżdżają | robocze, oznaczone jako sporne |
| Kąt nosowo-twarzowy | 30–40° | ok. 30–40° (Powell i Humphreys) | z podręcznika |
| Wysunięcie nosa / długość | 0,5–0,68 | proporcja Goode’a ok. 0,55–0,60 | sporne; nasza wersja mierzy od linii nasion–subnasale |
| Warga górna do linii E | −0,09…0,01 długości nos–pogonion | −4 mm (Ricketts, Björk) | sprawdzone w mm; przeliczone na ułamek długości ok. 100–110 mm, więc ok. −0,04 |
| Warga dolna do linii E | −0,06…0,03 | −2 mm | j.w. |
| Kąt płaszczyzny twarzy | −2…7° od pionu | 87,8° ± 3,6° (Downs, twardotkankowy), 91° (Holdaway, miękkotkankowy) | sporne; to inne punkty niż w oryginałach |
| Kąt żuchwowo-szyjny | 90–115° | ok. 105–120° (Powell i Humphreys) | z podręcznika; nasz dolny kraniec jest niższy niż źródło. Do uzgodnienia |
| Kąt gonialny | 115–130° (kobiety 118–133°) | ok. 130° ± 7° (Björk), zależnie od badania | z podręcznika |
| Kąt płaszczyzny żuchwy | 18–30° | FMA Tweeda 25° ± 5° | z podręcznika |
| Projekcja brody | −0,08…0,02 wysokości dolnej twarzy | brak normy w takiej postaci | robocze (ok. −5…+1 mm) |
| Udziały pionowe (nos, warga, broda, podbródek) | patrz kod | klasyczna zasada „dolna trzecia 1/3 + 2/3” | sporne lub robocze |
| Czoło, policzek, rozpiętość oczodół–tragion | patrz kod | brak | robocze |

## Silnik 0.8.0 (2026-12-06)

- **Kąt H (Holdaway)**: kąt między płaszczyzną twarzy (nasion–pogonion) a linią H (pogonion–labrale superius). Przedział
  7–15°; 7–14° jest sprawdzone (badanie polskie wyżej), 15° to górna granica z podręcznika, niesprawdzona. Pewność:
  ustalona. Waga 0,6.
- **Kąt Z (Merrifield)**: kąt między poziomą Frankfurtu a linią od pogonion do bardziej wysuniętej wargi. Przedział
  71–89° (80° ± 9°), z podręcznika, oznaczony jako sporny. Waga 0,5.
- **Wypukłość twarzy** zawężona do 160–176°.
- Dwa nowe wejścia zwiększają liczbę wejść modelu z 123 do 125, więc zmieniają się liczniki pokrycia i wynik każdej
  analizy z profilem bocznym. Zapis wzorca: `tests/golden/scores-0.8.0.json`.

## Co jeszcze nie jest zrobione

- **Kąt żuchwowo-szyjny**: nasz dolny kraniec (90°) jest niższy niż w źródle (105–120°). Nie ruszam go bez sprawdzenia
  oryginału, bo to wartość z podręcznika.
- **Normy według płci i pochodzenia.** Wszystkie wartości wyżej opisują głównie dorosłych rasy białej. Dla innych grup
  rozrzut jest duży (np. kąt nosowo-wargowy 95,8° w próbie z północnych Indii wobec 102°), więc wynik trzeba czytać
  jako położenie względem tego odniesienia, nie jako ocenę.

## Błąd, który to ujawnił

Do silnika 0.7.1 „do przodu” w profilu było pionem, nie kierunkiem patrzenia twarzy. Przez to projekcja brody,
linia E, płaszczyzna twarzy i pionowe udziały dawały bezsensowne liczby, a przedział projekcji brody (0,2–0,42)
był dobrany do tej błędnej liczby. Szczegóły w PR z poprawką.
