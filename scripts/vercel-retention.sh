#!/usr/bin/env bash
# Sets how long Vercel keeps old FaceLab deployments (preview, failed, cancelled). Production is not touched.
# Safe by default: prints the request and changes nothing. Add --apply to send it.
#   VERCEL_TOKEN=...  VERCEL_TEAM_ID=team_...  scripts/vercel-retention.sh [--apply]
# Deleting a deployment cannot be undone, so read docs/deploy.md ("Deployment retention") first.
set -euo pipefail
PROJECT="${VERCEL_PROJECT_ID:-prj_YgWWFmoUSXTLOicUgFVcYrUOuKOD}"
BODY='{"deploymentExpiration":{"expirationDaysPreview":30,"expirationDaysErrored":3,"expirationDaysCanceled":3}}'
URL="https://api.vercel.com/v9/projects/$PROJECT?teamId=${VERCEL_TEAM_ID:?set VERCEL_TEAM_ID}"
echo "PATCH $URL"; echo "$BODY"
if [ "${1:-}" != "--apply" ]; then echo "(dry run: nothing sent. Add --apply to send.)"; exit 0; fi
curl -fsS -X PATCH "$URL" -H "Authorization: Bearer ${VERCEL_TOKEN:?set VERCEL_TOKEN}" \
  -H "Content-Type: application/json" -d "$BODY" | head -c 600; echo
