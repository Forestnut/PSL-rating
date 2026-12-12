# Twarz 3D w FaceLab (3D-0): porównanie dróg i decyzja architektoniczna

Dokument porównuje trzy podejścia do modelu 3D twarzy z `docs/plan-final.md` (sekcja 3D-0) pod kątem dokładności,
licencji komercyjnych, prywatności i kosztu wdrożenia (założenie na dziś: **zero płatnych API i zero płatnych serwerów GPU**).

## Porównanie trzech ścieżek

| Kryterium | 1. Siatka MediaPipe 468 pkt (z głębią) | 2. Dopasowanie 3DMM (FLAME / BFM / DECA / EMOCA) | 3. Czujnik głębi telefonu (TrueDepth / LiDAR) |
| --- | --- | --- | --- |
| **Gdzie działa** | w przeglądarce (WASM, już w aplikacji `0.10.35`) | serwer Python/GPU albo ciężki ONNX/WebGPU | natywna aplikacja mobilna (głównie iOS) |
| **Koszt na użytkownika** | **0 zł** (100 % na urządzeniu) | wysoki (GPU / długi czas inferencji) | 0 zł w sprzęcie użytkownika, ale wymaga aplikacji iOS |
| **Licencja do komercjalizacji** | Apache 2.0 (bezpieczna; `0.10.35` nie wysyła telemetrii) | **ryzyko:** FLAME i Basel Face Model (BFM) mają licencje **niekomercyjne** | SDK Apple (brak opłat licencyjnych za model) |
| **Dokładność głębi (`z`)** | przybliżona z jednego zdjęcia 2D z przodu (słaba w profilu i na linii żuchwy) | dobra w widoku 3/4, ale wymaga walidacji na realnych zdjęciach | bardzo dobra (milimetrowa skala bezwzględna) |
| **Zastosowanie w wyniku PSL** | **nie** (tylko wizualizacja) | dopiero po zmierzeniu błędu względem 2D i czystej licencji | tak, w przyszłości (osobny etap badawczy) |

## Czego siatka MediaPipe nie potrafi

MediaPipe Face Landmarker wyznacza 468 wierzchołków (plus 10 punktów tęczówki) na podstawie jednego obrazu 2D.
Współrzędna `z` opisuje względną głębię względem środka głowy, ale:

1. przy silnym obrocie (>60°) siatka gubi profil;
2. brak tu prawdziwej skali w milimetrach;
3. rekonstrukcja głębi żuchwy, kątów gonialnych i projekcji podbródka opiera się na uśrednionym priorytecie modelu,
   a nie na pomiarze stereoskopowym lub z wielu kątów.

Z tego powodu pokazywanie liczb pomiarowych wyliczonych z siatki 3D MediaPipe byłoby złamaniem zasady „brak wymyślonych
danych” (`PROJECT_GUIDELINES.md` §2).

## Wniosek i kolejność wdrożenia

1. **Teraz — 3D-1 (podgląd wizualny 3D):** wykorzystujemy istniejącą siatkę 468 punktów i punkty FaceLab (już obecne po
   detekcji z przodu) do lekkiego, obracanego podglądu 3D na ekranie wyników (`Canvas 2D`, bez ciężkich zależności 3D,
   0 zł kosztu). Podgląd jest zawsze wyraźnie oznaczony jako **wizualizacja pomocnicza, nieużywana do obliczeń wyniku**.
2. **Później — 3D-2 (pomiary z 3D):** ewentualna rekonstrukcja 3D z krótkiego wideo wokół głowy albo czujnika głębi
   telefonu wymaga najpierw wyboru komercyjnie wolnego modelu lub klasycznej fotogrametrii wielowidokowej oraz pomiaru
   błędu względem punktów 2D przed włączeniem jakiejkolwiek nowej metryki do scoringu.
