# Lepsze landmarki (P6): co zrobiono i co zmierzyć

**Stan:** w kontenerze nie ma zestawów MUCT/London ani modelu MediaPipe, więc **pomiary błędu nie zostały wykonane**.
Zgodnie z planem zrobiono tylko punkt 4 (odrzucanie/ostrzeganie przy złych wejściach). Kandydaci 1–3 i 5 czekają na
pomiar u Jakuba i **nie są włączeni**.

## Wprowadzone (bez wpływu na dokładność punktów)

- `lib/detectionQuality.ts`: czyste funkcje oceniające wynik detektora. Ostrzeżenia po ludzku: kilka twarzy, twarz
  za mała (<4% kadru lub <160 px), twarz wypełnia prawie cały kadr, twarz dotyka krawędzi, głowa obrócona (>25°)
  lub przechylona w pionie (>20°).
- `detectLandmarks`: `numFaces` 1 → 2, żeby w ogóle zobaczyć drugą twarz; wybierana jest największa, a nie pierwsza
  (blendshapes i macierz pozy brane z tej samej twarzy). Ostrzeżenia trafiają do `DetectionResult.warnings`.
- Test `tests/detection-quality.test.ts`. Profil (bok) nadal ręczny.

## Do zmierzenia (kolejność prób, włączać tylko przy poprawie błędu i czasie <2×)

| Kandydat | Błąd przed | Błąd po | Czas przed/po | Decyzja |
| --- | --- | --- | --- | --- |
| 1. Dwuprzebiegowa detekcja (wycięcie twarzy z marginesem) | – | – | – | do zmierzenia |
| 2. Uśrednianie z odbiciem (przód) | – | – | – | do zmierzenia |
| 3. Wygładzenie wąskich elementów (snapping) | – | – | – | do zmierzenia |
| 5. Model float32 / parametry pewności | – | – | – | do zmierzenia |

Uruchomienie: `pnpm eval:london` i `pnpm eval:muct` lokalnie (zob. `real-photo-evaluation.md`), wynik wkleić do tabeli.
