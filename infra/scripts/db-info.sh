#!/usr/bin/env bash
set -euo pipefail

pg_ctlcluster 16 main start || true

echo "--- roles ---"
su - postgres -c "psql -d k12 -qAt -c \"select rolname from pg_roles where rolname in ('k12','app_runtime','app_internal') order by 1;\""

echo "--- postgres socket connection ---"
su - postgres -c "psql -d k12 -qAt -c \"select current_user, current_database();\""

echo "--- k12 tcp connection ---"
PGPASSWORD=k12_dev_password psql -h 127.0.0.1 -p 55432 -U k12 -d k12 -qAt -c "select current_user, current_database();"

echo "--- listeners ---"
ss -ltnp | grep 55432 || true

echo "--- clusters ---"
pg_lsclusters
