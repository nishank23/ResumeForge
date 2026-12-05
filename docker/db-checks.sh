#!/usr/bin/env bash
# CI only: start a throwaway PostgreSQL 18 + pgvector cluster inside this container,
# then run every database suite against it. Nothing here touches a real database.
set -euo pipefail
[[ "${FORGE_DB_CHECKS:-}" == 1 ]]
test ! -e /app/.local
export PGDATA=/tmp/forge-ci-pg PGHOST=127.0.0.1 PGPORT=55432 PGUSER=resume_forge
PGPASSWORD=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
export PGPASSWORD
install -d -o postgres -g postgres -m 700 "$PGDATA"
# Create as root, then hand over: with fs.protected_regular (GitHub runners), root
# may not write to another user's file in sticky /tmp.
(umask 077 && printf '%s\n' "$PGPASSWORD" > /tmp/forge-ci-pw)
chown postgres /tmp/forge-ci-pw
gosu postgres initdb --username=resume_forge --pwfile=/tmp/forge-ci-pw --auth=scram-sha-256 >/dev/null
rm /tmp/forge-ci-pw
gosu postgres pg_ctl --wait --log=/tmp/forge-ci-pg.log --options="-c listen_addresses=127.0.0.1 -p 55432" start >/dev/null
trap 'gosu postgres pg_ctl --mode=immediate stop >/dev/null 2>&1 || true' EXIT
createdb resume_forge_dev
install -d -m 700 /app/.local
printf 'DATABASE_URL=postgresql://resume_forge:%s@127.0.0.1:55432/resume_forge_dev\n' "$PGPASSWORD" > /app/.local/database.env
unset PGPASSWORD
status=0
for suite in \
  "@resume-forge/prisma-client test:db" \
  "@resume-forge/workspace-service test:db" \
  "@resume-forge/profile-service test:db" \
  "@resume-forge/auth-service test:db" \
  "@resume-forge/resume-service test:db" \
  "@resume-forge/resume-service test:editor:db"; do
  read -r package script <<< "$suite"
  echo "::group::$package $script"
  if pnpm --filter "$package" "$script"; then echo "::endgroup::"; else echo "::endgroup::"; echo "::error::$package $script failed"; status=1; fi
done
exit "$status"
