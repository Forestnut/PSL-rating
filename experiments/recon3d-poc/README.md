# UVFaceFusion R&D Proof of Concept (`experiments/recon3d-poc/`)

Izolowane środowisko R&D do lokalnego uruchomienia **UVFaceFusion** (`https://github.com/grignarder/UVFaceFusion`, SIGGRAPH Asia 2026 Journal Track) na **NVIDIA RTX 3060 (12 GB VRAM)** i rzetelnej oceny jakości rekonstrukcji geometrii 3D.

> **Ważne ograniczenia tego PoC:**
> - **Brak integracji produkcyjnej:** ten katalog nie modyfikuje silnika FaceLab (`apps/`, `packages/`), konfiguracji Supabase ani workflowów CI. Nie buduje backendu FastAPI.
> - **Wyłącznie R&D niekomercyjne:** `Pixel3DMM` ma licencję **CC BY-NC 4.0**, a oryginalny checkpoint `VGGT-1B` pozostaje niekomercyjny. Nie wolno używać tego pipeline'u w komercyjnej produkcji bez wymiany komponentów na licencje komercyjne i zgodności z GPL-3.0.
> - **Brak degradacji metody na siłę:** wrapper nie upraszcza ani nie zmienia oryginalnego algorytmu UVFaceFusion, żeby „upchnąć” go w 12 GB VRAM. Jeśli etap VGGT przekroczy pamięć, narzędzie uczciwie raportuje wąskie gardło i wskazuje alternatywy.

---

## Szybki start w Google Colab (0 MB na dysku, bez instalacji WSL/CUDA)

Jeśli nie chcesz instalować WSL, CUDA ani pobierać wag lokalnie, uruchom gotowy notebook [`colab_uvfacefusion.ipynb`](./colab_uvfacefusion.ipynb) na darmowym GPU w Google Colab (**T4 15 GB VRAM**, Linux CUDA):

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Forestnut/PSL-rating/blob/main/experiments/recon3d-poc/colab_uvfacefusion.ipynb)

1. Kliknij powyższy badge (lub otwórz `experiments/recon3d-poc/colab_uvfacefusion.ipynb` w [Google Colab](https://colab.research.google.com/) → *File → Open notebook → GitHub*).
2. Ustaw runtime GPU: *Runtime → Change runtime type → T4 GPU* (albo L4 / A100, jeśli dostępne).
3. Uruchamiaj komórki po kolei:
   - sprawdzenie `nvidia-smi`, CUDA i PyTorch,
   - klonowanie repozytoriów oraz instalacja `open3d`, `pyfacer`, `nvdiffrast`, `Pixel3DMM` i `VGGT`,
   - pobranie wag do dokładnych ścieżek `./pretrained_weights/vggt_weights.pt` i `./pretrained_weights/fusion_net.pth` (z opcjonalnym odczytem z Google Drive),
   - wgranie krótkiego filmu z telefonu lub 16 zdjęć (upload w Colabie albo z Google Drive),
   - uruchomienie `prepare_views.py` → `run_uvfacefusion.py --stage all` z pomiarem czasu i peak VRAM,
   - pobranie gotowych plików `result.ply` i `telemetry.json`.

> **Uwaga dot. T4:** karta T4 (Turing, CC 7.5) ma 15 GB VRAM, ale nie wspiera natywnie sprzętowego `bfloat16` — notebook wypisuje ostrzeżenie z Kroku 1, aby w razie potrzeby użyć runtime L4/A100.

---

## 1. Co zostało sprawdzone statycznie vs. co wymaga RTX 3060

Ponieważ środowisko CI / VM deweloperska nie posiada GPU CUDA, tabela rozdziela zakres weryfikacji:

| Element | Zweryfikowane statycznie / testami CPU | Wymaga lokalnego uruchomienia na RTX 3060 |
| --- | --- | --- |
| Kontrakt wejścia `grignarder/UVFaceFusion` | Tak (`preprocess.py`, `infer.py`, `examples/example1/`) — **16 plików `.png`, `512×512`, center-crop kwadratowy** | Rzeczywista jakość detekcji `retinaface/mobilenet` i maski `farl/celebm/448` |
| Bug rozszerzeń w upstream | Tak — `preprocess.py` zapisuje `mv_image/{name}` z oryginalnym rozszerzeniem, a `infer.py:456` wymusza `{image_name}.png` | Potwierdzenie pełnego przebiegu `preprocess.py` → `infer.py` na realnych kadrach |
| `prepare_views.py` | Tak — logika cropu, kontrakt `.png`, odrzucanie duplikatów, wybór kątów, `manifest.json` | Ekstrakcja z realnego wideo `.mp4`/`.mov`/`.webm` z `cv2` / estymatorem pozy |
| `run_uvfacefusion.py` | Tak — `--dry-run`, walidacja struktury repozytorium, wag i `.png` | Faktyczny czas etapów i `torch.cuda.max_memory_allocated()` na CUDA |
| `compare_geometry.py` | Tak — parser `.ply` (ASCII/binary LE), alignment sztywny i similarity, maskowany Chamfer Distance, 4 sekcje raportu | Porównanie rzeczywistych siatek `result.ply` między skanami / silnikami |
| Wagi i jakość geometrii 3D | Nie (brak wag i GPU) | Pobranie checkpointów, wykonanie inferencji, ocena wizualna i ilościowa |

---

## 2. Tabela licencji (4 kolumny)

Zweryfikowano bezpośrednio względem metadanych i plików `LICENSE` repozytoriów upstream (`2026-12-22`):

| Komponent | Kod | Wagi | Dane treningowe | Zależności |
| --- | --- | --- | --- | --- |
| **UVFaceFusion** (`grignarder/UVFaceFusion`) | **GPL-3.0** (`LICENSE`, copyleft — wymaga udostępnienia kodu pochodnego na GPL-3.0) | `fusion_net.pth` (Tsinghua Cloud) — brak osobnego pliku licencji wag; traktować jak restrykcyjne / wyłącznie R&D do czasu potwierdzenia przez autorów | W opisie repozytorium brak pełnej listy zbiorów; bazuje na estymacji z Pixel3DMM + VGGT (szczegóły w pracy arXiv:2607.18798) | `torch`, `open3d`, `opencv-python`, `nvdiffrast`, `pyfacer`, `Pixel3DMM`, `third_party/vggt` |
| **Pixel3DMM** (`SimonGiebenhain/pixel3dmm`) | **CC BY-NC 4.0** (wyłącznie użytek niekomercyjny) | **CC BY-NC 4.0** (`CKPT_UV_PRED`; zasoby FLAME2023 **nie** są wymagane przez UVFaceFusion) | Skany 3D / dane badawcze objęte ograniczeniami akademickimi; nie do użycia komercyjnego | `pytorch-lightning`, `torch`, `torchvision` |
| **VGGT** (`facebookresearch/vggt`) | **VGGT License** (v1, July 29, 2025 — dopuszcza użytek komercyjny z wyłączeniem militarnego) | **Dwa warianty:** `VGGT-1B` (oryginalny — **non-commercial**); `VGGT-1B-Commercial` (wymaga akceptacji formularza/gate na Hugging Face, dopuszcza użytek komercyjny poza militarnym) | Zbiory multi-view / wideo wykorzystane przez Meta/Oxford; podlegają warunkom `LICENSE.txt` i Acceptable Use Policy | `torch`, `torchvision`, `numpy`, `Pillow`, `huggingface_hub` |
| **pyfacer** (`FacePerceiver/facer`) | **MIT License** | Pretrained `retinaface/mobilenet` + `farl/celebm/448` pobierane z upstream (sprawdź warunki poszczególnych wag FaRL/RetinaFace przed użyciem komercyjnym) | Wagi FaRL/CelebAM i RetinaFace pochodzą z publicznych zbiorów badawczych (m.in. CelebA/WIDER FACE) | `torch`, `torchvision`, `numpy`, `opencv-python` |
| **nvdiffrast** (`NVlabs/nvdiffrast`) | NVIDIA Source Code License (niekomercyjna / sprawdź dokładny tekst przed dystrybucją komercyjną) | Brak osobnych wag | Brak | CUDA Toolkit, `torch`, kompilator C++ (`gcc`/`msvc`) |
| **Open3D** (`isl-org/Open3D`) | MIT License | Brak osobnych wag | Brak | `numpy`, biblioteki systemowe OpenGL/C++ |

---

## 3. Rzeczywisty kontrakt wejścia `grignarder/UVFaceFusion`

Zweryfikowane w `preprocess.py` i `infer.py`:

1. **Liczba i nazewnictwo obrazów:** `examples/example1/` zawiera **16 plików PNG** (`00003.png`..`00768.png`). Demo i `infer.py` oczekują zestawu 16 ujęć.
2. **Rozdzielczość i crop:** `preprocess.py` wykonuje `center_crop_square` i skalowanie `cv2.resize(..., (512, 512), interpolation=cv2.INTER_LINEAR)`.
3. **Kanały / normalizacja:**
   - `preprocess.py` konwertuje BGR → RGB `[0, 1]` float32 dla Pixel3DMM (`tar_rgb`) oraz RGB `[0, 255]` `uint8` (`byte()`) dla `pyfacer`.
   - `infer.py` wczytuje `mv_image/{image_name}.png`, konwertuje BGR → RGB `[0, 1]` i skaluje do `518×518` dla VGGT.
4. **Krytyczny bug upstream (`.jpg` vs `.png`):**
   - `preprocess.py` zapisuje `mv_image/{name}` z **oryginalnym rozszerzeniem** (`.jpg`, `.jpeg` lub `.png`).
   - `infer.py` (`load_data`, linia 456) **na sztywno** szuka `mv_image/{image_name}.png`.
   - Dlatego `prepare_views.py` zawsze zapisuje **`00000.png`..`00015.png`** (czysty RGB PNG `512×512`).
5. **Kolejność widoków:** `preprocess.py` i `infer.py` sortują nazwy plików leksykograficznie (`sorted(...)`). W `infer.py` flaga `random_sample_views=True` przy `num_views=imgs.shape[0]` tasuje kolejność użycia wszystkich 16 widoków — `prepare_views.py` mimo to utrzymuje deterministyczne, posortowane nazwy `00000.png`..`00015.png`.
6. **Wyjście:** `{preprocessed_dir}/result.ply` (Open3D `TriangleMesh` z kanoniczną topologią `./assets/canonical_mesh_flame.ply`).

---

## 4. Instalacja i pobranie wag (Windows / Linux + CUDA, RTX 3060 12 GB)

### Krok 1 — Środowisko Conda / venv z CUDA
Zalecane **Python 3.10–3.11**, sterownik NVIDIA wspierający CUDA 12.x i `PyTorch` z obsługą `bfloat16` (Ampere CC 8.6 — **RTX 3060 obsługuje `bfloat16`**):

```bash
conda create -n uvfacefusion python=3.11 -y
conda activate uvfacefusion

# Linux / Windows — dobierz build CUDA z https://pytorch.org/get-started/locally/
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
pip install numpy opencv-python open3d matplotlib scipy pytest
```

### Krok 2 — Klonowanie `UVFaceFusion` i zależności zewnętrznych
```bash
git clone https://github.com/grignarder/UVFaceFusion.git
cd UVFaceFusion

# 1) pyfacer (detekcja twarzy + parsing maski)
pip install git+https://github.com/FacePerceiver/facer.git

# 2) nvdiffrast (wymaga CUDA Toolkit + kompilatora C++: gcc/g++ na Linux, MSVC Build Tools na Windows)
pip install git+https://github.com/NVlabs/nvdiffrast.git

# 3) Pixel3DMM — zgodnie z oficjalnym README pobierz WYŁĄCZNIE wagi UV predictor.
#    Skrypt download_flame2023.sh NIE jest wymagany przez UVFaceFusion!
#    Repo: https://github.com/SimonGiebenhain/pixel3dmm
```

> **Windows tip:** kompilacja `nvdiffrast` najstabilniej działa w środowisku *x64 Native Tools Command Prompt for VS 2022* (lub w WSL2 Ubuntu).

### Krok 3 — Pobranie wag do dokładnych ścieżek upstream
Umieść pliki w katalogu `./pretrained_weights/` wewnątrz sklonowanego `UVFaceFusion`:

1. **VGGT** (`https://github.com/facebookresearch/vggt`):
   - Do niekomercyjnego R&D: checkpoint `facebook/VGGT-1B` (lub po akceptacji warunków: `facebook/VGGT-1B-Commercial`).
   - Zmień nazwę pliku i zapisz jako: `./pretrained_weights/vggt_weights.pt`.
2. **UVFaceFusion (`fusion_net.pth`)**:
   - Link z oficjalnego README: `https://cloud.tsinghua.edu.cn/f/a76f042852bb4191bf2f/`.
   - Zapisz jako: `./pretrained_weights/fusion_net.pth`.
3. **Pixel3DMM UV predictor**:
   - Skonfiguruj ścieżkę zgodnie z `pixel3dmm.env_paths.CKPT_UV_PRED` (bez pobierania FLAME2023).
4. **pyfacer**:
   - Pobierze automatycznie `retinaface/mobilenet` i `farl/celebm/448` przy pierwszym uruchomieniu `preprocess.py`.

---

## 5. Analiza pamięci RTX 3060 (12 GB VRAM) i ograniczenia

Na karcie **RTX 3060 12 GB** (`Compute Capability 8.6`, `bfloat16` aktywne w `infer.py`):

| Etap | Co zużywa VRAM | Ryzyko OOM na 12 GB | Uwaga |
| --- | --- | --- | --- |
| `preprocess.py` | Pixel3DMM (`512×512`, B=1 + flip) + `pyfacer` (`retinaface/mobilenet` + `farl/celebm/448`, B=1) | **Niskie** | Uruchamiany osobno klatka po klatce (`for name in names:`). |
| `infer.py` — **VGGT-1B** | `vggt_model.aggregator(images.float())` dla batcha `(1, 16, 3, 518, 518)` + `camera_head` + `depth_head` | **Wysokie (główne wąskie gardło)** | Same wagi `VGGT-1B` to ~2.5–5 GB (w zależności od precision przy ładowaniu), a `aggregator` dla 16 widoków naraz w **pełnym `torch.load` (FP32) + aktywacjach uwagi** może przekroczyć 12 GB VRAM. Warto zwrócić uwagę, że `infer.py` wrzuca `images.float()` wewnątrz `autocast(bfloat16)`. |
| `infer.py` — `nvdiffrast` + `MultiViewFusionCompletionNet` | Rasteryzacja szablonu `512×512` + `fusion_net` (`base_channels=48`, 16 map UV `512×512`) | **Średnie / niskie** | Jeśli VGGT nadal rezyduje na GPU obok `fusion_net`, szczyt VRAM kumuluje się (VGGT + fusion_net + bufory UV). |

### Uczciwe alternatywy (bez degenerowania metody)
1. **Zawsze uruchamiaj `preprocess.py` i `infer.py` jako osobne procesy** (`run_uvfacefusion.py --stage preprocess`, potem `--stage infer`), aby Pixel3DMM i pyfacer zwolniły VRAM przed załadowaniem VGGT.
2. **Sprawdź telemetrię `run_uvfacefusion.py --telemetry-out telemetry.json`:** wrapper mierzy czas wall-clock każdego etapu i `torch.cuda.max_memory_allocated()`.
3. **Jeśli wystąpi OOM w `VGGT-1B` na 12 GB VRAM:**
   - W upstream `facebookresearch/vggt` (aktualizacja May 15, 2026) poprawiono bug z nadmiarowymi tensorami pośrednimi (~2–3× mniej VRAM na tej samej liczbie klatek) — warto sprawdzić czy `third_party/vggt` w `UVFaceFusion` zawiera ten fix.
   - Zamiast sztucznie ucinać liczbę ujęć poniżej 16 (co zaburza porównanie z oryginalną metodą z pracy), przetestuj oryginalny pipeline na maszynie z **16–24 GB VRAM** (np. RTX 3090 / 4090 / A10G) jako referencję, a dopiero potem oceniaj wariant z mniejszą liczbą widoków.

---

## 6. Użycie skryptów PoC

### A. Przygotowanie 16 ujęć (`prepare_views.py`)

Tryb 1 — folder z 16 zdjęciami (walidacja, center-crop kwadratowy, resize `512×512`, konwersja do `.png`):
```bash
python3 experiments/recon3d-poc/prepare_views.py \
  --images-dir ./raw_photos_16 \
  --output-dir ./poc_data/subject1/views
```

Tryb 2 — ekstrakcja 16 najlepszych klatek z krótkiego filmu (`.mp4`/`.mov`/`.webm`):
```bash
python3 experiments/recon3d-poc/prepare_views.py \
  --video ./subject1_scan.mp4 \
  --output-dir ./poc_data/subject1/views \
  --expected-views 16
```
Generuje `00000.png`..`00015.png` oraz `manifest.json` (ostrość, rozkład kątowy/czasowy, odrzucone niemal identyczne duplikaty, flagi zasłonięć/niestabilnej ekspresji gdy dostępny jest opcjonalny detektor).

### B. Uruchomienie UVFaceFusion (`run_uvfacefusion.py`)

Sprawdzenie kontraktu i wag bez GPU (`--dry-run`):
```bash
python3 experiments/recon3d-poc/run_uvfacefusion.py \
  --uvfacefusion-repo /path/to/UVFaceFusion \
  --views-dir ./poc_data/subject1/views \
  --work-dir ./poc_data/subject1/preprocessed \
  --dry-run
```

Pełne uruchomienie na RTX 3060 z pomiarem czasu i szczytowego VRAM:
```bash
python3 experiments/recon3d-poc/run_uvfacefusion.py \
  --uvfacefusion-repo /path/to/UVFaceFusion \
  --views-dir ./poc_data/subject1/views \
  --work-dir ./poc_data/subject1/preprocessed \
  --stage all \
  --telemetry-out ./poc_data/subject1/telemetry.json
```

### C. Rzetelne porównanie geometrii (`compare_geometry.py`)
```bash
python3 experiments/recon3d-poc/compare_geometry.py \
  --mesh-a ./poc_data/subject1/run1/result.ply \
  --mesh-b ./poc_data/subject1/run2/result.ply \
  --report-json ./poc_data/subject1/compare.json \
  --report-md ./poc_data/subject1/compare.md
```
Opcjonalnie: `--mask-json` (wspólna maska regionu twarzy / indeksy wierzchołków), `--landmarks-a` / `--landmarks-b` (jawne mapowanie landmarków 3D — bez niego sekcja 2 raportuje jawnie `unavailable`), `--mode repeatability` lub `--mode cross-engine`.

### D. Lekkie testy jednostkowe (bez GPU/PyTorch/wag)
```bash
python3 -m unittest discover -s experiments/recon3d-poc/tests -v
```

---

## 7. Ścieżka kolejnych benchmarków (po ocenie UVFaceFusion)

Dopiero po rzetelnej ocenie wyników UVFaceFusion na realnych skanach (geometria, powtarzalność, czas, VRAM):
1. **Krok 2 — `MV-HRN`** (porównanie dokładności geometrii i detalu na tym samym zestawie ujęć oraz pamięci VRAM).
2. **Opcjonalnie Krok 3 — `MICA + Metrical Tracker`** (wyłącznie jeśli potrzebna będzie **prawdziwa skala metryczna w mm**, pamiętając o ograniczeniach licencyjnych FLAME).
