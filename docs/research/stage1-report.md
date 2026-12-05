# Etap 1 – raport: co mamy i ile to jest warte

Stan z 2026-12-05. Krótko i szczerze.

## Co powstało

- **Gładka krzywa** punktacji (silnik 0.7.0): 100 tylko w środku zakresu, 90 na jego krawędziach.
- **Pomiar na ocenach ludzi**: `pnpm eval:london` liczy cechy 102 twarzy z London Set i zestawia je z ocenami 2513 osób.
- **Kalibracja w Pythonie** (`services/ml`): regiony twarzy + płeć → oczekiwana ocena 1–7; wynik to plik danych w `packages/domain`.
- **Panel w aplikacji**: „Estimated rating by people” z zakresem 80% i percentylem; tylko dla niezmienionego profilu PSL i bez ręcznych nadpisań.
- **Chmura** (Supabase, darmowy plan): konta, prywatne zdjęcia za zgodą osoby, porównania par, ranking Bradley–Terry osobno dla płci.

## Ile to jest warte (wynik pomiaru)

| | r (walidacja krzyżowa) | typowy błąd |
|---|---|---|
| sama płeć | 0,42 | 0,70 |
| dawny wynik ogólny silnika, bez płci | 0,06 | 0,77 |
| **model kalibracji** (regiony + płeć) | **0,53** | **0,65** |

- Dawny wynik ogólny prawie nie przewiduje ocen ludzi. Nie wolno go nazywać „PSL”.
- Model jest umiarkowany, nie mocny: twarz dodaje do samej płci niewiele, a zakres 80% to około ±0,8 punktu na skali 1–7.
- Kryterium końca etapu („korelacja zmierzona na zbiorze walidacyjnym”) jest spełnione tylko częściowo: liczba 0,53 pochodzi z walidacji krzyżowej na tym samym zbiorze, na którym wybieraliśmy model, więc jest raczej optymistyczna. **Prawdziwą walidacją będzie dopiero zbiór, którego model nie widział.**

## Czego nie wiemy

- Jak model działa poza młodymi osobami o neutralnym wyrazie twarzy ze zdjęć frontalnych (London Set).
- Jak przełożyć oceny 1–7 na skalę PSL. Dopóki nie ma na to danych, nie pokazujemy liczby „PSL”.
- Czy ocena znajomych zgadza się z London Set. To da się sprawdzić dopiero po zebraniu własnych porównań.

## Co dalej (w tej kolejności)

1. **Zebrać własne porównania** na stronie Rate faces: kilkadziesiąt zdjęć za zgodą osób i kilkaset głosów. Dziś każde konto widzi tylko własne zdjęcia (tak ustawiono zabezpieczenia), więc głosy zbiera jedno konto: znajomi głosują na nim po kolei, na jednym urządzeniu. To wystarcza na ranking zbiorczy, ale nie rozróżnia, kto jak głosował. Wspólny zbiór dla wielu kont (zaproszenia, osobne głosy każdej osoby, zgoda na pokazywanie zdjęcia innym) to osobna zmiana schematu, którą zrobimy, gdy będzie taka potrzeba.
2. **Zmierzyć** korelację rankingu znajomych z oceną modelu na tych samych twarzach (model ich nie widział). To da pierwszą uczciwą liczbę.
3. Jeśli wyjdzie dobrze: dopasować skalę PSL i pokazać drugą liczbę. Jeśli słabo: powiedzieć to wprost w aplikacji i rozbudować dane, zamiast poprawiać wzór.
4. Normy osobno dla płci wymagają źródeł; nie dodajemy ich bez nich.
