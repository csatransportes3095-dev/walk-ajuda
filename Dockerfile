FROM node:22-slim

ARG DUMPLING_VERSION=v8.5.7
ARG DUMPLING_SHA256=535cb9775849c4cf1c1d25b00c59342c41b006ca1a673a288da2118047d874c9

# Instalar Python3, pip, poppler-utils e dependências para weasyprint
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    python3 \
    python3-pip \
    python3-cffi \
    poppler-utils \
    libpango-1.0-0 \
    libpangoft2-1.0-0 \
    libharfbuzz-subset0 \
    libcairo2 \
    libgdk-pixbuf2.0-0 \
    libffi-dev \
    fonts-liberation \
    fonts-dejavu-core \
    mariadb-client \
    tesseract-ocr \
    tesseract-ocr-por \
    tesseract-ocr-eng \
    openssl \
    && rm -rf /var/lib/apt/lists/*

# Dumpling oficial para exportação lógica compatível com TiDB/MySQL.
RUN curl --proto '=https' --tlsv1.2 -fsSL \
      "https://tiup-mirrors.pingcap.com/dumpling-${DUMPLING_VERSION}-linux-amd64.tar.gz" \
      -o /tmp/dumpling.tar.gz \
    && echo "${DUMPLING_SHA256}  /tmp/dumpling.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/dumpling.tar.gz -C /usr/local/bin dumpling \
    && chmod 0755 /usr/local/bin/dumpling \
    && rm -f /tmp/dumpling.tar.gz

# Instalar WeasyPrint e validar no build que as bibliotecas nativas estao carregando.
# Se Pango/Harfbuzz faltar, o deploy falha aqui em vez de quebrar o PDF em producao.
RUN pip3 install weasyprint --break-system-packages \
    && /usr/local/bin/weasyprint --version

WORKDIR /app
COPY . .
RUN sed -i 's/\r$//' /app/scripts/render-start.sh && chmod +x /app/scripts/render-start.sh
RUN npm install -g pnpm@10.4.1 \
    && pnpm install --frozen-lockfile \
    && node scripts/patch-admin-login-data-reload.mjs \
    && node scripts/patch-loans-due-today-filter.mjs \
    && node scripts/patch-backup-resilience-20260909.mjs \
    && node scripts/patch-backup-direct-stream-20260909.mjs \
    && node scripts/patch-media-backup-recovery-tool-20260909.mjs \
    && node scripts/patch-admin-backup-media-panel-20260909.mjs \
    && node scripts/patch-backup-core-no-r2-20260909.mjs \
    && node scripts/patch-media-drive-auth-diagnostics-20260909.mjs \
    && node scripts/patch-admin-customers-mobile-performance-20260909.mjs \
    && node scripts/patch-admin-customers-referrer-photo-20260909.mjs \
    && node scripts/patch-admin-customers-referral-filter-20260909.mjs \
    && node scripts/patch-admin-customers-referral-photo-stack-20260909.mjs \
    && node scripts/patch-admin-customers-filter-conflict-20260914.mjs \
    && node scripts/patch-admin-orders-status-background-20260909.mjs \
    && node scripts/patch-status-custom-colors-20260909.mjs \
    && node scripts/patch-admin-order-group-border-only-20260910.mjs \
    && node scripts/patch-raffle-profile-update-gate-20260910.mjs \
    && node scripts/patch-media-local-export-20260910.mjs \
    && node scripts/patch-schedule-finalize-after-photo-stage-20260911.mjs \
    && node scripts/patch-h2ads-schedule-topbar-sticky-groups-20260914.mjs \
    && node scripts/patch-h2ads-layout-hotfix-20260914.mjs \
    && node scripts/patch-h2ads-desktop-layout-20260914.mjs \
    && node scripts/patch-desktop-refresh-flicker-20260914.mjs \
    && node scripts/patch-h2ads-photo-analysis-filter-20260917.mjs \
    && node scripts/fix-patch-loans-client-filters-syntax-20260914.mjs \
    && node scripts/patch-loans-client-filters-20260914.mjs \
    && node scripts/patch-loans-client-filter-safety-20260915.mjs \
    && node scripts/patch-loans-manual-limit-priority-20260915.mjs \
    && node scripts/patch-admin-customer-photo-download-20260914.mjs \
    && node scripts/patch-admin-orders-login-email-filter-20260915.mjs \
    && node scripts/fix-email-history-patch-runtime-escape-20260915.mjs \
    && node scripts/patch-email-generator-history-ownership-20260915.mjs \
    && node scripts/fix-email-history-domain-options-20260915.mjs \
    && node scripts/patch-admin-orders-mobile-login-layout-20260915.mjs \
    && node scripts/patch-admin-loan-limit-overview-20261229.mjs \
    && pnpm run build

ENV NODE_ENV=production
ENV BACKUP_DUMPLING_BINARY=/usr/local/bin/dumpling
ENV BACKUP_R2_CONCURRENCY=1
CMD ["/app/scripts/render-start.sh"]