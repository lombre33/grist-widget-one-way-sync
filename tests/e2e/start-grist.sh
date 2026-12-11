#!/usr/bin/env bash
# Lance un Grist jetable (image officielle) pour le test d'intégration, crée un utilisateur de
# test, sa clé d'API et un site d'équipe (seul un site d'équipe accepte l'écriture anonyme par
# formulaire). Écrit l'adresse, la clé et l'équipe dans tests/e2e/.env.json.
# GRIST_EGRESS_ALLOWED_INTERNAL_IPS=* : les builds récents de Grist (« latest » du 11 décembre 2026, après la 1.7.23) refusent par défaut tout
# webhook vers une adresse interne, et ceux de ces essais visent localhost (statut « invalid », envoi abandonné sans nouvel essai). La 1.7.23 ignore la variable.
# Usage : tests/e2e/start-grist.sh   (Docker requis ; GRIST_IMAGE=mirror.gcr.io/gristlabs/grist:latest
# si Docker Hub limite les téléchargements)
# Variante des tests de charge (tests/e2e/charge.mjs, CHAOS=1) : un second Grist derrière un mandataire qui
# fait échouer les envois à volonté ; il écoute sur INTERNAL_PORT et le mandataire sur PORT :
#   PORT=8494 INTERNAL_PORT=8493 CONTAINER=grist-sync-chaos ENV_FILE=.env-chaos.json tests/e2e/start-grist.sh
# Second Grist ordinaire, à côté du premier (essai de montée de version tests/e2e/upgrade.mjs) :
#   PORT=8494 CONTAINER=grist-sync-upg ENV_FILE=.env-upg.json tests/e2e/start-grist.sh
# Variante « instance qui n'autorise pas les webhooks vers elle-même » (tests/e2e/tools/probe-webhook-refused.mjs) :
#   PORT=8474 CONTAINER=grist-sync-refus ENV_FILE=.env-refus.json WEBHOOK_DOMAINS=example.com tests/e2e/start-grist.sh
set -euo pipefail
PORT=${PORT:-8484}
INTERNAL_PORT=${INTERNAL_PORT:-$PORT}
CONTAINER=${CONTAINER:-grist-sync-e2e}
ENV_FILE=${ENV_FILE:-.env.json}
EMAIL=test@sync.local
HERE="$(cd "$(dirname "$0")" && pwd)"

# Sans mandataire, Grist écoute sur PORT dans le conteneur aussi : ses envois de webhooks visent http://localhost:$PORT depuis l'intérieur.
INSIDE_PORT=8484
[ "$PORT" = "$INTERNAL_PORT" ] && INSIDE_PORT=$PORT
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" -p "$INTERNAL_PORT:$INSIDE_PORT" -e PORT="$INSIDE_PORT" \
  -e GRIST_SESSION_SECRET=e2e-only-not-a-secret \
  -e GRIST_IN_SERVICE=true -e GRIST_DEFAULT_EMAIL="$EMAIL" -e GRIST_TEST_LOGIN=1 -e GRIST_ORG_IN_PATH=true \
  -e APP_HOME_URL="http://localhost:$PORT" \
  -e ALLOWED_WEBHOOK_DOMAINS="${WEBHOOK_DOMAINS:-localhost:$PORT}" \
  -e GRIST_EGRESS_ALLOWED_INTERNAL_IPS='*' \
  ${GRIST_IMAGE:-gristlabs/grist:latest} >/dev/null

# Avec un mandataire (PORT différent du port interne), les envois de webhooks visent http://localhost:$PORT depuis
# l'intérieur du conteneur, où rien n'écoute : un relais (node, déjà dans l'image) les renvoie vers l'hôte.
if [ "$PORT" != "$INTERNAL_PORT" ]; then
  GATEWAY=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
  docker exec -d "$CONTAINER" node -e "const n=require('net');n.createServer(c=>{const u=n.connect($PORT,'$GATEWAY');c.pipe(u);u.pipe(c);u.on('error',()=>c.destroy());c.on('error',()=>u.destroy())}).listen($PORT)"
fi

JAR="$(mktemp)"
KEY=""
for _ in $(seq 1 60); do
  curl -sf -c "$JAR" -b "$JAR" -o /dev/null "http://localhost:$INTERNAL_PORT/test/login?username=$EMAIL&name=Test&next=http://localhost:$PORT/" 2>/dev/null || { sleep 2; continue; }
  KEY=$(curl -s -b "$JAR" -X POST -H "X-Requested-With: XMLHttpRequest" "http://localhost:$INTERNAL_PORT/api/profile/apiKey" || true)
  [[ "$KEY" =~ ^[0-9a-f]{40}$ ]] && break
  KEY=""; sleep 2
done
[ -n "$KEY" ] || { echo "Grist ne répond pas" >&2; exit 1; }

for _ in $(seq 1 30); do
  ORG=$(curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
    "http://localhost:$INTERNAL_PORT/api/orgs" -d '{"name":"Synchro test","domain":"synctest"}' || true)
  [[ "$ORG" =~ ^[0-9]+$ ]] && break
  sleep 2
done
printf '{"grist":"http://localhost:%s","apiKey":"%s","team":"synctest","email":"%s","container":"%s"}\n' \
  "$PORT" "$KEY" "$EMAIL" "$CONTAINER" > "$HERE/$ENV_FILE"
echo "Grist prêt sur http://localhost:$PORT (équipe synctest)"
