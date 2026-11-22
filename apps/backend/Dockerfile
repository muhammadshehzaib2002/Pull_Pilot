# Build from the REPO ROOT (npm workspaces): docker build -f apps/backend/Dockerfile .
FROM node:22-alpine AS build
# Prisma engines need openssl on alpine
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/
COPY packages/review-markdown/package.json packages/review-markdown/
RUN npm ci --workspace=apps/backend
COPY packages/review-markdown packages/review-markdown
COPY apps/backend apps/backend
RUN npm run --workspace=apps/backend prisma:generate \
  && npm run --workspace=apps/backend build \
  # workspaces split deps between root and workspace node_modules — the
  # runtime stage copies both; guarantee the dir exists for the COPY
  && mkdir -p apps/backend/node_modules

# =============================================================================
# LINTER RUNNER (docs/linters.md) — a separate image, built only on request:
#   docker build -f apps/backend/Dockerfile --target linter-runner -t aipr-linter-runner .
# It holds the ~40 linters / SAST tools and the small HTTP runner the worker
# calls (dist/linter-runner.js). docker-compose.prod.yml runs it with no
# network route except an internal one to the worker, read-only, as uid 1000.
# The API/worker image below is unchanged and contains none of these tools.
# Versions are pinned here and in apps/backend/linters/*. Downloads are from
# each project's GitHub releases; add SHA-256 checks when you first build.
# =============================================================================
FROM golang:1.24.1-bookworm AS linter-go
ENV CGO_ENABLED=0 GOBIN=/out GOFLAGS=-trimpath
RUN go install github.com/securego/gosec/v2/cmd/gosec@v2.22.2 \
  && go install github.com/mgechev/revive@v1.7.0 \
  && go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.7 \
  && go install github.com/zricethezav/gitleaks/v8@v8.24.0 \
  && go install golang.stackrox.io/kube-linter/cmd/kube-linter@v0.7.2 \
  && go install github.com/terraform-linters/tflint@v0.55.1 \
  && go install github.com/bufbuild/buf/cmd/buf@v1.50.0

FROM checkmarx/kics:v2.1.5 AS linter-kics

FROM node:22-bookworm-slim AS linter-node
WORKDIR /opt/pullpilot-linters
COPY apps/backend/linters/package.json ./package.json
# --ignore-scripts: no package lifecycle scripts run while the tools are installed.
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-bookworm-slim AS linter-runner
ARG TRIVY_VERSION=0.76.0
ARG TRUFFLEHOG_VERSION=3.88.0
ARG SHELLCHECK_VERSION=0.10.0
ARG HADOLINT_VERSION=2.12.0
ARG TYPOS_VERSION=1.30.2
ARG SQUAWK_VERSION=1.6.1
ARG PMD_VERSION=7.11.0
ARG CHECKSTYLE_VERSION=10.21.4
ARG KTLINT_VERSION=1.5.0
ARG DETEKT_VERSION=1.23.8
ARG PHPSTAN_VERSION=2.1.8
ARG PSALM_VERSION=6.8.8
ARG PHPCS_VERSION=3.12.0
ARG RUBOCOP_VERSION=1.74.0
ENV LINTERS=/opt/pullpilot-linters
RUN mkdir -p /usr/share/man/man1 \
  && apt-get update && apt-get install -y --no-install-recommends \
       ca-certificates curl unzip xz-utils util-linux \
       python3 python3-venv \
       php-cli php-xml php-mbstring php-tokenizer \
       ruby \
       openjdk-17-jre-headless \
       cppcheck \
  && rm -rf /var/lib/apt/lists/*
# Python tools: three virtualenvs (checkov and njsscan pin conflicting dependencies).
COPY apps/backend/linters/requirements*.txt $LINTERS/
RUN python3 -m venv $LINTERS/venv && $LINTERS/venv/bin/pip install --no-cache-dir -r $LINTERS/requirements.txt \
  && python3 -m venv $LINTERS/venv-checkov && $LINTERS/venv-checkov/bin/pip install --no-cache-dir -r $LINTERS/requirements-checkov.txt \
  && python3 -m venv $LINTERS/venv-njsscan && $LINTERS/venv-njsscan/bin/pip install --no-cache-dir -r $LINTERS/requirements-njsscan.txt \
  && mkdir -p $LINTERS/bin \
  && for t in bandit cfn-lint detect-secrets flawfinder mypy pylint ruff sqlfluff yamllint zizmor; do ln -s $LINTERS/venv/bin/$t $LINTERS/bin/$t; done \
  && ln -s $LINTERS/venv-checkov/bin/checkov $LINTERS/bin/checkov \
  && ln -s $LINTERS/venv-njsscan/bin/njsscan $LINTERS/bin/njsscan
# Single-binary tools from GitHub releases.
RUN set -eux; cd /tmp; \
  curl -fsSL "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/trivy_${TRIVY_VERSION}_Linux-64bit.tar.gz" | tar -xz -C $LINTERS/bin trivy; \
  curl -fsSL "https://github.com/trufflesecurity/trufflehog/releases/download/v${TRUFFLEHOG_VERSION}/trufflehog_${TRUFFLEHOG_VERSION}_linux_amd64.tar.gz" | tar -xz -C $LINTERS/bin trufflehog; \
  curl -fsSL "https://github.com/koalaman/shellcheck/releases/download/v${SHELLCHECK_VERSION}/shellcheck-v${SHELLCHECK_VERSION}.linux.x86_64.tar.xz" | tar -xJ --strip-components=1 -C $LINTERS/bin "shellcheck-v${SHELLCHECK_VERSION}/shellcheck"; \
  curl -fsSLo $LINTERS/bin/hadolint "https://github.com/hadolint/hadolint/releases/download/v${HADOLINT_VERSION}/hadolint-Linux-x86_64"; \
  curl -fsSL "https://github.com/crate-ci/typos/releases/download/v${TYPOS_VERSION}/typos-v${TYPOS_VERSION}-x86_64-unknown-linux-musl.tar.gz" | tar -xz -C $LINTERS/bin ./typos; \
  curl -fsSLo $LINTERS/bin/squawk "https://github.com/sbdchd/squawk/releases/download/v${SQUAWK_VERSION}/squawk-linux-x64"; \
  curl -fsSLo $LINTERS/bin/ktlint "https://github.com/pinterest/ktlint/releases/download/${KTLINT_VERSION}/ktlint"; \
  curl -fsSLo $LINTERS/phpstan.phar "https://github.com/phpstan/phpstan/releases/download/${PHPSTAN_VERSION}/phpstan.phar"; \
  curl -fsSLo $LINTERS/psalm.phar "https://github.com/vimeo/psalm/releases/download/${PSALM_VERSION}/psalm.phar"; \
  curl -fsSLo $LINTERS/phpcs.phar "https://github.com/PHPCSStandards/PHP_CodeSniffer/releases/download/${PHPCS_VERSION}/phpcs.phar"; \
  curl -fsSLo $LINTERS/checkstyle.jar "https://github.com/checkstyle/checkstyle/releases/download/checkstyle-${CHECKSTYLE_VERSION}/checkstyle-${CHECKSTYLE_VERSION}-all.jar"; \
  curl -fsSLo pmd.zip "https://github.com/pmd/pmd/releases/download/pmd_releases%2F${PMD_VERSION}/pmd-dist-${PMD_VERSION}-bin.zip"; \
  unzip -q pmd.zip -d $LINTERS && ln -s $LINTERS/pmd-bin-${PMD_VERSION}/bin/pmd $LINTERS/bin/pmd; \
  curl -fsSLo detekt.zip "https://github.com/detekt/detekt/releases/download/v${DETEKT_VERSION}/detekt-cli-${DETEKT_VERSION}.zip"; \
  unzip -q detekt.zip -d $LINTERS && ln -s $LINTERS/detekt-cli-${DETEKT_VERSION}/bin/detekt-cli $LINTERS/bin/detekt-cli; \
  printf '#!/bin/sh\nexec php -d memory_limit=1G %s/phpstan.phar "$@"\n' $LINTERS > $LINTERS/bin/phpstan; \
  printf '#!/bin/sh\nexec php -d memory_limit=1G %s/psalm.phar "$@"\n' $LINTERS > $LINTERS/bin/psalm; \
  printf '#!/bin/sh\nexec php %s/phpcs.phar "$@"\n' $LINTERS > $LINTERS/bin/phpcs; \
  printf '#!/bin/sh\nexec java -Xmx512m -jar %s/checkstyle.jar "$@"\n' $LINTERS > $LINTERS/bin/checkstyle; \
  chmod 0755 $LINTERS/bin/*; rm -f /tmp/*.zip
# RuboCop's parser (prism) builds a native extension: the compiler and Ruby headers are
# installed for this step only and removed in the same layer; the version check proves it still loads.
RUN set -eux; apt-get update; apt-get install -y --no-install-recommends ruby-dev build-essential; \
  gem install rubocop -v "${RUBOCOP_VERSION}" --no-document; \
  apt-get purge -y --auto-remove ruby-dev build-essential; rm -rf /var/lib/apt/lists/*; \
  rubocop --version
COPY --from=linter-go /usr/local/go /usr/local/go
COPY --from=linter-go /out/ $LINTERS/bin/
COPY --from=linter-kics /app/bin/kics $LINTERS/bin/kics
COPY --from=linter-kics /app/bin/assets $LINTERS/bin/assets
COPY --from=linter-node /opt/pullpilot-linters/node_modules $LINTERS/node_modules
COPY apps/backend/linters/configs $LINTERS/configs
# The runner itself is plain Node with no npm dependencies.
COPY --from=build /app/apps/backend/dist /app/apps/backend/dist
ENV PATH=$LINTERS/bin:$LINTERS/node_modules/.bin:/usr/local/go/bin:$PATH \
    LINTER_CONFIG_DIR=$LINTERS/configs \
    LINTER_PRLIMIT=true \
    LINTER_RUNNER_PORT=8080 \
    GOTOOLCHAIN=local \
    NODE_ENV=production
EXPOSE 8080
USER 1000:1000
WORKDIR /tmp
CMD ["node", "/app/apps/backend/dist/linter-runner.js"]

# =============================================================================
# API / WORKER IMAGE (default target)
# =============================================================================
FROM node:22-alpine
RUN apk add --no-cache openssl
# The Semgrep SAST probe is opt-in per repo (`security.semgrep`) and off by
# default, so the binary is not shipped unless asked for. Build with
# `--build-arg INSTALL_SEMGREP=true` to bake it in; otherwise set SEMGREP_BIN to
# a binary mounted into the container, or the probe auto-skips.
ARG INSTALL_SEMGREP=false
RUN if [ "$INSTALL_SEMGREP" = "true" ]; then \
      apk add --no-cache python3 py3-pip && \
      pip install --break-system-packages --no-cache-dir semgrep; \
    fi
ENV NODE_ENV=production
WORKDIR /app
# Keep the full workspace node_modules: it includes the generated Prisma client
# and the prisma CLI, which the entrypoint uses for `migrate deploy` on boot.
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/packages/review-markdown ./packages/review-markdown
COPY --from=build --chown=node:node /app/apps/backend/node_modules ./apps/backend/node_modules
COPY --from=build --chown=node:node /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=build --chown=node:node /app/apps/backend/dist ./apps/backend/dist
COPY --chown=node:node apps/backend/prisma ./apps/backend/prisma

EXPOSE 4000
WORKDIR /app/apps/backend
USER node
# Apply pending migrations, then start the API. Reviews run in the worker service.
CMD ["sh", "-c", "npx --no-install prisma migrate deploy --schema prisma/schema.prisma && node dist/index.js"]
