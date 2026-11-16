#!/usr/bin/env bash
set -euo pipefail

pg_ctlcluster 16 main start || true

for _ in $(seq 1 20); do
  if pg_isready -h 127.0.0.1 -p 55432 >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

# 保持 WSL 实例存活，避免 Windows 侧连接期间 PostgreSQL 被 WSL 空闲关闭。
sleep 600
