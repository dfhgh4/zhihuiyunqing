#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

echo "[ci] install"
pnpm install --frozen-lockfile

echo "[ci] typecheck"
pnpm typecheck

echo "[ci] lint"
pnpm lint

echo "[ci] test database"
bash infra/scripts/db-test-reset.sh

echo "[ci] unit/integration tests"
pnpm test

echo "[ci] build"
pnpm build

echo "[ci] PASS"
