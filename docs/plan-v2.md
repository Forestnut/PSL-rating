# FaceLab — plan rozwoju v2 (5 fal)

Krótka mapa drogowa kolejnych 5 fal prac po zamknięciu paczek P0–P6 (stan na grudzień 2026). Każda fala to samodzielny etap produktowo-techniczny oparty na zasadach z [`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md) i [`roadmap.md`](./roadmap.md): wszystko działa lokalnie i deterministycznie bez AI, z czytelnym pochodzeniem danych.

## Przegląd fal

| Fala | Cel | Zakres i kluczowe rezultaty |
| --- | --- | --- |
| **Fala 1** | **Krytyczne poprawki i flow skanowania** *(w toku)* | Naprawa kamery mobilnej z fallbackiem systemowego aparatu (`FileInput capture`), odblokowanie przycisku `2D photo` w podglądzie 3D (`FaceMesh3D`), automatyczna klasyfikacja widoku z pozy (`classifyViewFromPose`), ekran skanowania (`ScanOverlay`) i płynne przejście do wyników (`/analysis/:id`), podgląd zamrożonych snapshotów (`SnapshotViewerModal`) w `History` i na `Dashboard`, usuwanie analiz z `Dashboard`, doprecyzowanie limitów SMTP w `cloud-setup.md`. |
| **Fala 2** | **Automatyzacja profilu i cech** | Model punktów profilu (PyTorch → ONNX w przeglądarce) osiągający ≥ 85 % pokrycia modelu przy zdjęciu przód + bok bez ręcznego klikania, kontrola jakości wejścia (wiele twarzy, skala, obrót) oraz opcjonalna szybka ocena cech (skóra, włosy, oczy) z jawnym oznaczeniem źródła. |
| **Fala 3** | **Kalibracja PSL i normy płciowe** | Zebranie własnych porównań par (`/rate`), przeliczenie wyniku z London/własnego zbioru na skalę PSL z przedziałem niepewności i percentylem oraz uzupełnienie norm odniesienia osobno dla płci ze sprawdzonymi źródłami. |
| **Fala 4** | **Chmura, synchronizacja i grupy znajomych** | Adapter persystencji w chmurze obok lokalnego IndexedDB (konta, import/eksport kopii), włączenie wspólnych zbiorów `shared_sets` z zaproszeniami na kod oraz porównania postępu przed/po z osią czasu. |
| **Fala 5** | **Coach, 3D i gotowość komercyjna** | Protokół zdjęć i przypomnienia o postępie, profile referencyjne (bezpieczne pod kątem praw do wizerunku), dalsze badania nad rekonstrukcją 3D ze zdjęć/wideo, pełna zgodność z RODO, bramka 18+ i przygotowanie pod wdrożenie komercyjne. |

## Zasady realizacji

1. **Najpierw deterministyczna geometria, AI zawsze opcjonalne** — żadna fala nie może uzależniać wyniku lub podstawowego działania aplikacji od płatnego API.
2. **Spójność danych i historii** — zmiany profilu lub silnika nigdy nie nadpisują wstecz zapisanych snapshotów (`SnapshotViewerModal`, `History`, `Compare`).
3. **Jakość i mobilność** — brak surowych `<select>` / `<input type="file">`, kontrast WCAG AA oraz pełna użyteczność na ekranach 320 px+.
