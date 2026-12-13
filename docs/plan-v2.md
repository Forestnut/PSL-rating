# FaceLab — plan rozwoju v2 (5 fal)

Mapa drogowa pięciu fal rozwoju FaceLab po zamknięciu paczek P0–P6 (stan na grudzień 2026). Każda fala opiera się na zasadach z [`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md) i [`roadmap.md`](./roadmap.md): rdzeń geometryczny działa lokalnie i deterministycznie bez AI, z jawnym pochodzeniem każdej liczby.

## Status fal

| Fala | Status | Cel | Zrealizowany zakres |
| --- | --- | --- | --- |
| **Fala 1** | **Wdrożona** (PR #76) | **Krytyczne poprawki i flow skanowania** | Kamera mobilna z progresywnymi ograniczeniami `getUserMedia` i fallbackiem aparatu systemowego (`FileInput capture`), odblokowanie przycisku `2D photo` w `FaceMesh3D`, automatyczna klasyfikacja widoku (`classifyViewFromPose`), ekran skanowania (`ScanOverlay`) i przejście bezpośrednio do `/analysis/:id`, `SnapshotViewerModal` w `History` i na `Dashboard`, usuwanie analiz z `Dashboard`, opis limitów SMTP w `cloud-setup.md`. |
| **Fala 2** | **Wdrożona** (PR #77) | **Jakość detekcji i dokładność scoringu** | Rekalibracja `lipFullness` do realistycznych norm (Farkas 1994, silnik `0.9.0`, złote rekordy `scores-0.9.0.json`), dwuetapowa detekcja z przycięciem i doprecyzowaniem (`detectionRefine.ts` + TTA), kontrola jakości wejścia (`detectionQuality.ts`, `photoCheck.ts`). |
| **Fala 3** | **Wdrożona** (PR #78) | **Redesign UX/UI i tryb offline AI** | Odświeżone ekrany analizy (`Results`, `Overview`, `Features`, `Plan`, `Simulate`, `Scoring`, `Report`), precyzyjne przyciąganie suwaków symulatora (`bestTargetInRange`), tryb offline z gotowym zestawem pytań i kopiowaniem promptów (`buildOfflineInsights`, `Free Offline Q&A & Copy Prompt Helper` w `AI.tsx` i `FaceGPT.tsx`). |
| **Fala 4** | **Wdrożona** (PR #79) | **Teksturowane 3D i karty do udostępniania** | Triangulacja Delaunaya i projekcja teksturowana ze zdjęcia w `FaceMesh3D` (`mesh3dTriangles.ts`, przełącznik `Face 3D` / `Wireframe` z nakładkami punktów i proporcji), interaktywna karta 3D bez zdjęć oraz publiczny widok `/share#<payload>` (`shareLink.ts`, `InteractiveResultCard`, `PublicShare`). |
| **Fala 5** | **W realizacji** | **PL/EN, poradniki, grupy znajomych i gotowość komercyjna** | Pełne przełączanie języka `EN` / `PL` (`i18n.ts`, przycisk w `TopNav`, wybór w `AppearanceSettings`, tłumaczenia nawigacji), słownik pojęć Beginner ↔ Pro i protokół zdjęć (`/guides`), prywatne grupy znajomych z kodami zaproszeń i rankingiem Bradleya–Terry’ego (`/groups`, `sharedSets.ts`), komercyjna strona produktowa `/welcome` z uczciwą tabelą Free Forever vs planowane Cloud Pro, strony prawne `/privacy` (RODO art. 9) i `/terms` (18+, charakter niemedyczny) oraz architektura komercyjna w [`commercial-architecture.md`](./commercial-architecture.md). |

## Co zostaje po Fali 5

1. **Własny model punktów profilu (ONNX w przeglądarce)** — automatyczne wykrywanie punktów na zdjęciu 90° bokiem do ≥ 85% pokrycia bez klikania ręcznego.
2. **Synchronizacja analiz w chmurze + płatności Stripe** — wdrożenie adaptera chmurowego dla analiz, migracja z planów Hobby/Free na Vercel Pro + Supabase Pro oraz uruchomienie subskrypcji i ról przez `apps/api` zgodnie z [`commercial-architecture.md`](./commercial-architecture.md).
3. **Coach i oś czasu postępów** — przypomnienia o zdjęciach w stałym protokole oświetlenia/ogniskowej oraz bezpieczne licencyjnie profile referencyjne.

## Zasady realizacji

1. **Najpierw deterministyczna geometria, AI zawsze opcjonalne** — żadna fala nie uzależnia wyniku ani działania aplikacji od płatnego API.
2. **Spójność danych i historii** — zmiany profilu lub silnika nigdy nie nadpisują wstecz zapisanych snapshotów (`SnapshotViewerModal`, `History`, `Compare`).
3. **Jakość i mobilność** — brak surowych `<select>` / `<input type="file">`, kontrast WCAG AA, brak wycieków do hostów trzecich oraz pełna użyteczność od szerokości 320 px.
