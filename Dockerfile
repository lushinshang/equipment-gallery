FROM node:22-trixie-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Install headless Blender and numpy (required for glTF/GLB export)
RUN apt-get update && apt-get install -y --no-install-recommends \
    blender \
    python3-numpy \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

COPY workspace/package.json workspace/package-lock.json ./
RUN npm ci --no-audit --no-fund
RUN npx playwright install --with-deps chromium

EXPOSE 5174
CMD ["npx", "vite", "--host", "0.0.0.0"]
