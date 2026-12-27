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

> **Uwaga dot. darmowego Colaba i T4:**
> - **Darmowy Google Colab blokuje słowo `FaceFusion`** — do uruchomienia referencyjnego pipeline'u rozważ **Kaggle**, **płatny Colab L4/A100** albo inny worker GPU (16–24 GB VRAM).
> - Karta T4 (Turing, CC 7.5) ma 15 GB VRAM, ale nie wspiera natywnie sprzętowego `bfloat16` — notebook wypisuje ostrzeżenie z Kroku 1, aby w razie potrzeby użyć runtime L4/A100.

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

### Zmierzone na RTX 3060 12 GB (2026-12-26, Docker WSL2)

Obraz: `pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel` (Docker na WSL2, Windows):

| Element | Wynik | Szczegóły |
| --- | --- | --- |
| Kompilacja `nvdiffrast 0.4.0` + zależności | **OK** | Wymagała dodatkowych paczek `apt` (patrz [`Dockerfile`](./Dockerfile)) i Python ([`requirements-poc.txt`](./requirements-poc.txt)) |
| `vggt_weights.pt` | **OK** | 4.7 GB, HF `facebook/VGGT-1B` |
| `fusion_net.pth` | **OK** | 1.4 GB, Tsinghua Cloud |
| `uv.ckpt` (Pixel3DMM) | **OK** | 2.1 GB — oficjalny link Google Drive ma rate-limit; działający mirror HF: **`alexnasa/pixel3dmm`** (`uv.ckpt`) |
| Etap `preprocess` (`examples/example1`, 16 widoków) | **OK** | `exit=0`, czas **115.13 s**, peak VRAM **4023 MB** |
| Etap `infer` (VGGT-1B, 16 widoków naraz) | **ZABLOKOWANY** | VRAM **12056/12288 MiB** → WDDM shared-memory thrashing na Windows (100% GPU-Util, tylko ~54 W / 44 °C, zawieszenie >10 min) |

### Zmierzone na Kaggle GPU T4 x2 — pełny baseline E2E (2026-12-27)

Środowisko: **Tesla T4 14.56 GB VRAM**, Python **3.13.16**, PyTorch **2.11.0+cu130**:

| Element | Wynik | Szczegóły |
| --- | --- | --- |
| Bloker PyTorch >= 2.6 (`weights_only=True`) | **ROZWIĄZANY** | `p3dmm_system.load_from_checkpoint(uv.ckpt)` rzucał `_pickle.UnpicklingError` (`Unsupported global: omegaconf.dictconfig.DictConfig`). Obejście: **`TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1`** (domyślnie włączone w `run_uvfacefusion.py`, można wyłączyć flagą `--strict-weights-only`). |
| Etap `preprocess` (`examples/example1`, 16 widoków) | **OK** | `exit=0`, czas **71.19 s**, peak VRAM **4024.22 MB** |
| Etap `infer` (`examples/example1`, 16 widoków) | **OK** | `exit=0`, czas **46.14 s**, peak VRAM **12190.97 MB** (wyjaśnia, czemu RTX 3060 12 GB wisiał w swapie WDDM — zabrakło ok. 300–500 MB pod narzut CUDA/Windowsa). |
| Wyjście `result.ply` | **OK** | `337.0 KB`, **6986** wierzchołków, **13632** ścianek (trójkąty, **brak RGB**, **brak UV**). |
| Pełne E2E na prawdziwej twarzy (`/preview/capture-16`) | **OK** | Paczka `7.68 MB` `.zip` (`16× 512×512` PNG) → Kaggle UVFaceFusion → `result.ply` (`337 KB`, `6986` verts / `13632` faces) → wczytane i zweryfikowane w `/preview/mesh-sandbox` (siatka + inspektor `.zip`). |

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

## 4. Instalacja i pobranie wag (Docker / WSL2 / Linux + CUDA)

Gotowa definicja obrazu znajduje się w [`Dockerfile`](./Dockerfile) (baza `pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel`) oraz [`requirements-poc.txt`](./requirements-poc.txt).

### Krok 1 — Pakiety systemowe (`apt`) i zmienne środowiskowe
- **Bazowe do kompilacji `nvdiffrast` i OpenCV:** `git wget build-essential ninja-build libgl1 libglib2.0-0 libgomp1`
- **Dla Open3D w trybie headless:** `libegl1 libopengl0 libglx0 libusb-1.0-0 libosmesa6 libx11-6 libxext6 libxrender1 libxrandr2 libxinerama1 libxcursor1 libxi6`
- **Wymagane zmienne środowiskowe dla `pixel3dmm`:**
  ```bash
  export PIXEL3DMM_CODE_BASE=/workspace/pixel3dmm
  export PIXEL3DMM_PREPROCESSED_DATA=/workspace/data/preprocessed
  export PIXEL3DMM_TRACKING_OUTPUT=/workspace/data/tracking
  ```

### Krok 2 — Zależności Python i `UVFaceFusion`
Zalecane **Python 3.10–3.11**, sterownik NVIDIA wspierający CUDA 12.x i `PyTorch` z obsługą `bfloat16`:

```bash
# 1) Wszystkie zweryfikowane pakiety Python (m.in. pytorch-lightning, omegaconf, hydra-core,
#    trimesh, kornia, environs, loguru, tyro, yacs, scikit-learn, plyfile, pandas, libigl,
#    pyfacer, open3d, einops, timm, opencv-python-headless, huggingface_hub)
pip install -r experiments/recon3d-poc/requirements-poc.txt

# 2) nvdiffrast 0.4.0 (wymaga CUDA Toolkit + kompilatora C++: gcc/g++/ninja na Linux, MSVC na Windows)
pip install --no-build-isolation "git+https://github.com/NVlabs/nvdiffrast.git@v0.4.0"

# 3) Repozytorium UVFaceFusion + Pixel3DMM (FLAME2023 NIE jest wymagany)
git clone https://github.com/grignarder/UVFaceFusion.git
git clone https://github.com/SimonGiebenhain/pixel3dmm.git
```

> **Windows tip:** kompilacja `nvdiffrast` najstabilniej działa w środowisku *x64 Native Tools Command Prompt for VS 2022* albo w Dockerze (`experiments/recon3d-poc/Dockerfile`).

### Krok 3 — Pobranie wag do dokładnych ścieżek upstream
Umieść pliki w katalogu `./pretrained_weights/` wewnątrz sklonowanego `UVFaceFusion`:

1. **VGGT** (`https://github.com/facebookresearch/vggt`):
   - Do niekomercyjnego R&D: checkpoint `facebook/VGGT-1B` (4.7 GB; lub po akceptacji warunków: `facebook/VGGT-1B-Commercial`).
   - Zmień nazwę pliku i zapisz jako: `./pretrained_weights/vggt_weights.pt`.
2. **UVFaceFusion (`fusion_net.pth`, 1.4 GB)**:
   - Link z oficjalnego README: `https://cloud.tsinghua.edu.cn/f/a76f042852bb4191bf2f/`.
   - Zapisz jako: `./pretrained_weights/fusion_net.pth`.
3. **Pixel3DMM UV predictor (`uv.ckpt`, 2.1 GB)**:
   - Skonfiguruj ścieżkę zgodnie z `pixel3dmm.env_paths.CKPT_UV_PRED` (bez pobierania FLAME2023).
   - **Uwaga:** oficjalny link Google Drive z `pixel3dmm` ma rate-limit. Działający mirror na Hugging Face: **`alexnasa/pixel3dmm`**, plik **`uv.ckpt`**.
4. **pyfacer**:
   - Pobierze automatycznie `retinaface/mobilenet` i `farl/celebm/448` przy pierwszym uruchomieniu `preprocess.py`.

---

## 5. Analiza pamięci RTX 3060 (12 GB VRAM) i ograniczenia

Na karcie **RTX 3060 12 GB** (`Compute Capability 8.6`, `bfloat16` aktywne w `infer.py`) limit pamięci na etapie `infer` jest **potwierdzony pomiarowo** (test wykonany 2026-12-26 w Dockerze na WSL2):

| Etap | Co zużywa VRAM | Status na 12 GB | Pomiar / Uwaga |
| --- | --- | --- | --- |
| `preprocess.py` | Pixel3DMM (`512×512`, B=1 + flip) + `pyfacer` (`retinaface/mobilenet` + `farl/celebm/448`, B=1) | **OK** | `exit=0`, czas **115.13 s**, peak VRAM **4023 MB** (`examples/example1`, 16 widoków). |
| `infer.py` — **VGGT-1B** | `vggt_model.aggregator(images.float())` dla batcha `(1, 16, 3, 518, 518)` + `camera_head` + `depth_head` | **ZABLOKOWANY (OOM / thrashing)** | Wypełnia **12056/12288 MiB**. Na Windows/WSL2 wpada w WDDM shared-memory thrashing (100% GPU-Util, ~54 W / 44 °C, proces wisi >10 min). Na natywnym Linuxie 12 GB po prostu szybciej rzuci OOM zamiast wisieć w swapie WDDM. |
| `infer.py` — `nvdiffrast` + `MultiViewFusionCompletionNet` | Rasteryzacja szablonu `512×512` + `fusion_net` (`base_channels=48`, 16 map UV `512×512`) | Nieosiągnięty na 12 GB | Blokowany przez wcześniejsze przepełnienie VRAM przez VGGT-1B. |

### Rekomendowana kolejność dalszych kroków (bez cichej degradacji metody)

| Priorytet | Opcja | Opis | Uwaga |
| --- | --- | --- | --- |
| **1 (baseline)** | **Opcja B — GPU 16–24 GB** | Uruchomienie niezmodyfikowanego `infer.py` (16 widoków) jako punktu odniesienia zgodnego z metodą z papera | Test już leciał w Dockerze na WSL2 i 12 GB nie wystarcza. Zalecane GPU 16–24 GB: **Kaggle**, **płatny Colab L4/A100** albo inny worker GPU (**darmowy Colab blokuje słowo `FaceFusion`**). |
| **2 (opcjonalnie)** | **Opcja A — odchudzenie `infer` na 3060** | Test lżejszego wariantu lokalnego (np. 8 widoków / `bf16` / chunking) jako cienki wrapper, bez forka upstream | **Wyłącznie po zebraniu baseline'u z B.** Musi być jawnie oznaczony jako wariant (nie 1:1 z paperem) i porównany z baseline'em przez `compare_geometry.py`. |

Zawsze uruchamiaj `preprocess.py` i `infer.py` jako osobne procesy (`run_uvfacefusion.py --stage preprocess`, potem `--stage infer`) i zapisuj telemetrię przez `--telemetry-out telemetry.json`.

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

Pełne uruchomienie na GPU 16–24 GB (np. Kaggle T4) z logami na żywo, pomiarem czasu i szczytowego VRAM:
```bash
python3 experiments/recon3d-poc/run_uvfacefusion.py \
  --uvfacefusion-repo /path/to/UVFaceFusion \
  --views-dir ./poc_data/subject1/views \
  --work-dir ./poc_data/subject1/preprocessed \
  --stage all \
  --stream-logs \
  --telemetry-out ./poc_data/subject1/telemetry.json
```
Domyślnie wrapper ustawia `TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1` w środowisku podprocesów (obejście błędu PyTorch >= 2.6 dla `uv.ckpt`); aby wyłączyć, dodaj `--strict-weights-only`.

### C. Wypieczenie kolorów wierzchołków (`bake_vertex_colors.py`)
```bash
python3 experiments/recon3d-poc/bake_vertex_colors.py \
  --mesh ./poc_data/subject1/preprocessed/result.ply \
  --work-dir ./poc_data/subject1/preprocessed \
  --views-dir ./poc_data/subject1/views \
  --uvfacefusion-repo /path/to/UVFaceFusion \
  --output-ply ./poc_data/subject1/preprocessed/result_colored.ply \
  --report-json ./poc_data/subject1/color_report.json
```
Tworzy `result_colored.ply` (standardowe atrybuty `uchar red`, `uchar green`, `uchar blue` czytelne w `meshModelLoader.ts`) oraz raport pokrycia wierzchołków JSON. Preferuje `camera_projection` (gdy są macierze kamer), następnie natywne mapy UV z `work_dir` (`uv_map`), a na końcu bezpieczny fallback `orthographic_fallback`.

### D. Rzetelne porównanie geometrii (`compare_geometry.py`)
```bash
python3 experiments/recon3d-poc/compare_geometry.py \
  --mesh-a ./poc_data/subject1/run1/result.ply \
  --mesh-b ./poc_data/subject1/run2/result.ply \
  --report-json ./poc_data/subject1/compare.json \
  --report-md ./poc_data/subject1/compare.md
```
Opcjonalnie: `--mask-json` (wspólna maska regionu twarzy / indeksy wierzchołków), `--landmarks-a` / `--landmarks-b` (jawne mapowanie landmarków 3D — bez niego sekcja 2 raportuje jawnie `unavailable`), `--mode repeatability` lub `--mode cross-engine`.

### E. Lekkie testy jednostkowe (bez GPU/PyTorch/wag)
```bash
python3 -m unittest discover -s experiments/recon3d-poc/tests -v
```

---

## 7. Ścieżka kolejnych benchmarków (po ocenie UVFaceFusion)

Dopiero po rzetelnej ocenie wyników UVFaceFusion na realnych skanach (geometria, powtarzalność, czas, VRAM):
1. **Krok 2 — `MV-HRN`** (porównanie dokładności geometrii i detalu na tym samym zestawie ujęć oraz pamięci VRAM).
2. **Opcjonalnie Krok 3 — `MICA + Metrical Tracker`** (wyłącznie jeśli potrzebna będzie **prawdziwa skala metryczna w mm**, pamiętając o ograniczeniach licencyjnych FLAME).
