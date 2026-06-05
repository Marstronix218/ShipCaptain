#!/usr/bin/env bash
# Ensure the RocketRide local engine container has a writable data dir.
#
# The VSCode RocketRide extension starts the engine as the Docker container
# `rocketride-engine` (ghcr.io/rocketride-org/rocketride-engine) on 127.0.0.1:5565.
# In this build the container ships without /opt/data, so the engine (uid 999)
# can't write there and pipeline `use()` fails with:
#     [Errno 13] Permission denied: '/opt/data'
# This recreates the dir with correct ownership. Re-run it any time the engine
# container is restarted/recreated.
set -euo pipefail

CONTAINER="${ROCKETRIDE_ENGINE_CONTAINER:-rocketride-engine}"

if ! docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  echo "Engine container '$CONTAINER' is not running. Start it via the RocketRide VSCode extension first." >&2
  exit 1
fi

docker exec -u root "$CONTAINER" sh -c 'mkdir -p /opt/data && chown -R 999:999 /opt/data'
echo "OK: /opt/data is present and writable in '$CONTAINER'."
