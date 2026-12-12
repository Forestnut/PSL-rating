# Wykrywanie płci ze zdjęcia: opcje i rekomendacja

Stan: **niewdrożone**. Paczka P3 pyta o płeć wprost (`SexChoice`), nigdy jej nie zgaduje.

## Dlaczego pytamy

MediaPipe Face Landmarker (używany w `lib/detection.ts`) zwraca punkty, blendshape'y i macierz pozy. **Nie zwraca płci.**
Płeć wpływa na zakresy dymorfizmu w ocenie i na to, z kim porównujemy zdjęcie w Rate faces, więc błąd
psuje wynik. Dlatego wybór zawsze potwierdza osoba (poprzedni wybór jest tylko podpowiedzią).

## Opcje, gdyby jednak dodać podpowiedź

| Opcja | Licencja | Rozmiar | Uwagi |
| --- | --- | --- | --- |
| Mały klasyfikator ONNX/TF.js (np. z modeli UTKFace/FairFace) | zależy od zbioru: UTKFace tylko niekomercyjnie, FairFace CC BY 4.0 | 1–10 MB | Trzeba sprawdzić licencję wag, nie tylko zbioru |
| Klasyfikator na punktach MediaPipe (np. regresja logistyczna na proporcjach) | własna | kilka kB | Nasz własny, ale zbiór uczący musi być etyczny i oznaczony przez osoby |
| Model hostowany (API) | płatna | brak | Wysyłka zdjęcia poza urządzenie: sprzeczne z zasadą „AI opcjonalne, lokalnie” |

## Ryzyka

- Błędy rosną dla osób androgynicznych, trans, dzieci, innych etnicznych grup niż w zbiorze uczącym (znana stronniczość).
- Zgadnięta płeć pokazana jako fakt jest dla użytkownika obraźliwa i myląca.
- Dane biometryczne: bez wysyłania zdjęcia na serwer.

## Rekomendacja

Jeśli kiedyś: **tylko podpowiedź** (wstępnie zaznaczony przycisk z opisem „Zgaduję, potwierdź”), **po stronie przeglądarki**,
**opcjonalna** (przełącznik w Settings, domyślnie wyłączona), z modelem o jasnej licencji i zmierzonym błędem na
własnym zbiorze. Przed implementacją decyzja Jakuba o modelu i licencji.
