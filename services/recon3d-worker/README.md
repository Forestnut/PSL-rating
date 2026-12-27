# Przenośny Worker GPU 3D (`services/recon3d-worker`)

Lekki, niezależny od dostawcy chmury serwer HTTP (`FastAPI`), który realizuje asynchroniczny kontrakt `Recon3DProvider`:

- `GET /health` — status, GPU, obecność wag, nazwa aktywnego silnika (`uvfacefusion` lub własny adapter),
- `POST /v1/reconstruct` — przyjmuje 16 klatek PNG (`multipart/form-data`, pole `views`) **lub** archiwum `.zip` (`archive` / `application/zip`), zwraca `202 Accepted` z `job_id`,
- `GET /v1/jobs/{job_id}` — status (`queued | preprocessing | inferring | coloring | completed | failed`), postęp 0–100%, opis etapu, telemetria,
- `GET /v1/jobs/{job_id}/mesh` — pobiera gotową kolorową siatkę `.ply` (`result_colored.ply`, fallback `result.ply`) wraz z nagłówkami `X-Recon-*`.

> **Licencja R&D:** UVFaceFusion i Pixel3DMM są używane wyłącznie do badań (CC BY-NC / GPL). Architektura oddziela warstwę HTTP (`app.py`) od adaptera silnika (`engine.py`), dzięki czemu przy komercjalizacji podmienisz wyłącznie sam silnik 3D.

---

## Szybki start na Modal.com (3 komendy)

1. Zaloguj się i skonfiguruj CLI Modal:
   ```bash
   pip install modal && modal setup
   ```
2. Pobierz wagi modeli do trwałego `modal.Volume` (`facelab-recon3d-weights`):
   ```bash
   modal run services/recon3d-worker/modal_app.py::download_weights
   ```
   *(Uwaga: jeśli wagi `vggt_weights.pt` lub `fusion_net.pth` masz lokalnie lub w prywatnym mirrorze, możesz wgrać je komendą `modal volume put facelab-recon3d-weights ./vggt_weights.pt /vggt_weights.pt` oraz ustawić `UVFF_VGGT_HF_REPO` / `UVFF_FUSION_HF_REPO`.)*
3. Wdróż serverlessowy endpoint na GPU `L4` (24 GB VRAM, `max_containers=1`, `scaledown_window=60`, `timeout=600`):
   ```bash
   modal deploy services/recon3d-worker/modal_app.py
   ```

Po wdrożeniu skopiuj wyświetlony adres `https://<user>--facelab-recon3d-worker-web-app.modal.run` i:
- ustaw w Vercel jako `VITE_RECON3D_WORKER_URL`, **albo**
- wklej go na telefonie w `/preview/capture-16` w zwijanym panelu **Opcje zaawansowane / Debug** (zapisuje się w `sessionStorage`).

---

## Ochrona darmowych kredytów (\$30/mies.) i kosztów

1. W **Modal Dashboard -> Settings -> Usage & Billing** ustaw **twardy limit wydatków** (np. `\$25` / mies. oraz alert email przy `\$10`).
2. Serwis ma wbudowane bezpieczniki:
   - `max_containers=1` i `scaledown_window=60` (zero wiszących instancji GPU),
   - `MAX_JOBS_PER_HOUR` (domyślnie `20`),
   - opcjonalny token Bearer `RECON3D_WORKER_TOKEN` (zweryfikowany `hmac.compare_digest`),
   - TTL usuwający katalogi tymczasowe jobów po 30 minutach (`RECON3D_JOB_TTL_SECONDS=1800`).

---

## Migracja na inną chmurę (Docker)

`app.py` i `engine.py` nie mają żadnych importów `modal`:

```bash
docker build -f services/recon3d-worker/Dockerfile -t facelab-recon3d-worker .
docker run --gpus all -p 8000:8000 \
  -e MAX_JOBS_PER_HOUR=20 \
  -e RECON3D_WORKER_TOKEN=twoj-sekret \
  facelab-recon3d-worker
```

---

## Podmiana silnika przy komercjalizacji

1. Zaimplementuj klasę dziedziczącą po `ReconEngine` w nowym pliku (np. `commercial_engine.py`):
   ```python
   from engine import EngineHealth, ReconEngine, ReconResult

   class MyCommercialEngine(ReconEngine):
       @property
       def name(self) -> str:
           return "my-commercial-3d"

       def health(self) -> EngineHealth:
           return EngineHealth(engine=self.name, ready=True, gpu_available=True, weights_ready=True)

       def run(self, views_dir, work_dir, progress_cb=None) -> ReconResult:
           ...
   ```
2. Ustaw zmienną środowiskową:
   ```bash
   RECON3D_ENGINE=commercial_engine:MyCommercialEngine
   ```
Frontend, kolejka jobów, rate-limiter, autoryzacja i CORS pozostają bez zmian.
