# Portable FaceLab Recon3D GPU Worker (Docker — cloud-agnostic, zero Modal dependency)
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1 \
    PIXEL3DMM_CODE_BASE=/workspace/pixel3dmm \
    PIXEL3DMM_PREPROCESSED_DATA=/workspace/data/preprocessed \
    PIXEL3DMM_TRACKING_OUTPUT=/workspace/data/tracking \
    UVFACEFUSION_REPO_DIR=/workspace/UVFaceFusion \
    RECON3D_BAKER_SCRIPT=/workspace/experiments/recon3d-poc/bake_vertex_colors.py \
    RECON3D_ENGINE=uvfacefusion

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    wget \
    build-essential \
    ninja-build \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    libegl1 \
    libopengl0 \
    libglx0 \
    libusb-1.0-0 \
    libosmesa6 \
    libx11-6 \
    libxext6 \
    libxrender1 \
    libxrandr2 \
    libxinerama1 \
    libxcursor1 \
    libxi6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace/services/recon3d-worker

COPY services/recon3d-worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r ./requirements.txt \
    && pip install --no-cache-dir --no-build-isolation "git+https://github.com/NVlabs/nvdiffrast.git@v0.4.0"

RUN mkdir -p "${PIXEL3DMM_CODE_BASE}" "${PIXEL3DMM_PREPROCESSED_DATA}" "${PIXEL3DMM_TRACKING_OUTPUT}" /workspace/experiments/recon3d-poc

COPY services/recon3d-worker/__init__.py services/recon3d-worker/engine.py services/recon3d-worker/app.py ./
COPY experiments/recon3d-poc/bake_vertex_colors.py /workspace/experiments/recon3d-poc/bake_vertex_colors.py

EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
