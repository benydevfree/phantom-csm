#!/usr/bin/env bash
# Démonstration : le même message publié 2 fois, 1 seul effet.
set -euo pipefail
HOST=${DEPLOY_HOST:-root@167.233.223.247}
KEY=${DEPLOY_KEY:-$HOME/.ssh/phantom-csm.pem}
ssh -o BatchMode=yes -i "$KEY" "$HOST" \
  "docker exec phantom-queue-worker-1 node dist/demo-duplicate.js | grep -v '^{'"
