#!/usr/bin/env bash
# Déploie le commit courant sur dev-vps. Un dossier par version : rien n'est supprimé.
set -euo pipefail
HOST=${DEPLOY_HOST:-root@167.233.223.247}
KEY=${DEPLOY_KEY:-$HOME/.ssh/phantom-csm.pem}
DIR=/opt/phantom-csm/queue
REL=$DIR/releases/$(git rev-parse --short HEAD)
run() { ssh -o BatchMode=yes -i "$KEY" "$HOST" "$@"; }

git archive HEAD | run "mkdir -p $REL && tar -x -C $REL"
# Mots de passe créés une seule fois, sur le serveur.
run "test -f $DIR/.env || (umask 077; printf 'DB_PASSWORD=%s\nRABBITMQ_PASSWORD=%s\n' \$(openssl rand -hex 24) \$(openssl rand -hex 24) > $DIR/.env)"
run "docker compose --env-file $DIR/.env -f $REL/deploy/dev-vps/compose.yml up -d --build"
