# UVFaceFusion R&D Proof of Concept (non-commercial research only)
# Base image verified on RTX 3060 12 GB (WSL2 Docker): preprocess OK (115.13s, peak 4023 MB);
# infer (VGGT-1B, 16 views) requires 16-24 GB VRAM.
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-devel

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIXEL3DMM_CODE_BASE=/workspace/pixel3dmm \
    PIXEL3DMM_PREPROCESSED_DATA=/workspace/data/preprocessed \
    PIXEL3DMM_TRACKING_OUTPUT=/workspace/data/tracking

# Base build/runtime libs (nvdiffrast + OpenCV) and headless Open3D libs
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

WORKDIR /workspace

COPY requirements-poc.txt /tmp/requirements-poc.txt
RUN pip install --no-cache-dir -r /tmp/requirements-poc.txt \
    && pip install --no-cache-dir --no-build-isolation "git+https://github.com/NVlabs/nvdiffrast.git@v0.4.0"

RUN mkdir -p "${PIXEL3DMM_CODE_BASE}" "${PIXEL3DMM_PREPROCESSED_DATA}" "${PIXEL3DMM_TRACKING_OUTPUT}"

CMD ["/bin/bash"]
