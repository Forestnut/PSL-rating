# Kalibracja na London Set – pierwszy wynik

Dane: 102 twarze (Face Research Lab London Set, CC BY 4.0), oceny 1–7 od 2513 osób. Cechy policzył nasz silnik 0.7.0.

## Co wyszło

| Model | r (walidacja krzyżowa) | typowy błąd |
|---|---|---|
| Sama średnia oceny (bez twarzy) | 0 | 0,77 |
| Sama płeć | 0,42 | 0,70 |
| Obecny wynik ogólny silnika, bez płci | 0,06 | 0,77 |
| Wynik ogólny + płeć | 0,46 | 0,68 |
| Regiony twarzy (9) bez płci | 0,50 | 0,67 |
| **Regiony twarzy + płeć (wybrany)** | **0,53** | **0,65** |
| Wszystkie 59 metryk + płeć | 0,48 | 0,75 |

Walidacja krzyżowa: każda twarz jest oceniana modelem, który jej nie widział (5 części, 20 powtórzeń).

## Co to znaczy – po ludzku

- **Obecny wynik ogólny prawie nie przewiduje ocen ludzi** (r ≈ 0,2 bez poprawek na płeć, 0,06 w walidacji). Nie wolno go sprzedawać jako „wyniku PSL”.
- Dużą część dopasowania daje sama płeć (kobiety oceniane są wyżej). Twarz dodaje do tego tylko trochę: błąd spada z 0,70 do 0,65 punktu na skali 1–7.
- Z 59 metryk nie da się uczyć na 102 twarzach – model się przeuczył. Zostają regiony.
- Wagi regionów są niestabilne (np. szczęka wychodzi lekko ujemna, choć pojedynczo koreluje dodatnio). **Nie interpretujemy ich jako „co jest ważne”** – to tylko najlepsza prosta na tej próbce.
- Przedział 80% dla nowej twarzy ma ok. ±0,8 punktu na skali 1–7 (szerokość 1,7), a typowe odchylenie ocen między twarzami to 0,77. Przedział jest więc szeroki. Ma być pokazywany razem z liczbą.

## Ograniczenia danych

- Tylko 102 twarze, głównie młode osoby, neutralny wyraz, zdjęcia frontalne.
- Oceniający są z jednej populacji; oceny są względne („na tle przeciętnej”), nie absolutne.
- Wiek koreluje z oceną (−0,38) i nie jest w modelu.
- Wynik silnika jest bardzo ściśnięty (62–73), więc różnice są małe.
- Wybór modelu spośród kilku też został dopasowany do tych samych 102 twarzy, więc 0,53 jest raczej optymistyczne.

## Co dalej

1. Pokazywać oszacowanie z przedziałem i percentylem, a liczbę PSL tylko tam, gdzie istnieje kalibracja (etap 1, PR 4).
2. Zebrać własne porównania par od znajomych (Bradley–Terry), żeby mieć drugi, większy zbiór i zweryfikować model na twarzach, których nie widział.
3. Dopiero po tym mówić o „wiarygodnym” wyniku.

Dane modelu: `packages/domain/src/scoring/calibration-london.json`, kod stosujący: `calibration.ts`, dopasowanie: `services/ml/fit_calibration.py`.
