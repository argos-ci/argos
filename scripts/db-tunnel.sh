#!/bin/bash
#
# Forward a local port to the production database, through AWS Session Manager.
#
# The tunnel goes through an instance in the database's network
# (infra/lib/database-tunnel-stack.ts): psql, TablePlus and
# `pnpm run dev:prod-ro` connect to 127.0.0.1:5433.
#
#   scripts/db-tunnel.sh              # keep it running, Ctrl+C to close
#   scripts/db-tunnel.sh --check      # fail unless the tunnel is open
#
# Log in with scripts/rds-token.sh.

set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=scripts/db-env.sh
source "${SCRIPTS}/db-env.sh"

is_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/${TUNNEL_PORT}") 2>/dev/null
}

case "${1:-}" in
  "") ;;
  --check)
    if ! is_open; then
      echo "No tunnel to the production database. Run \`scripts/db-tunnel.sh\` in another terminal, then retry." >&2
      exit 1
    fi
    exit 0
    ;;
  *)
    echo "usage: scripts/db-tunnel.sh [--check]" >&2
    exit 1
    ;;
esac

if ! command -v session-manager-plugin >/dev/null 2>&1; then
  echo "session-manager-plugin not found - install it with \`brew install --cask session-manager-plugin\`." >&2
  exit 1
fi

if is_open; then
  echo "Port ${TUNNEL_PORT} is already in use - the tunnel may be open in another terminal." >&2
  exit 1
fi

trap 'exit 0' INT TERM

# Session Manager closes a tunnel nobody uses, and a laptop going to sleep drops
# it. Reopen it, so a database client left open only has to reconnect.
while true; do
  # Read every time: deploying the stack can replace the instance.
  if ! INSTANCE_ID=$(aws cloudformation describe-stacks \
    --region "${RDS_REGION}" \
    --stack-name argos-database-tunnel-production \
    --query "Stacks[0].Outputs[?OutputKey=='InstanceId'].OutputValue" \
    --output text); then
    "${SCRIPTS}/require-aws-session.sh"
    exit 1
  fi

  STARTED=${SECONDS}
  aws ssm start-session \
    --region "${RDS_REGION}" \
    --target "${INSTANCE_ID}" \
    --document-name AWS-StartPortForwardingSessionToRemoteHost \
    --parameters "host=${RDS_HOST},portNumber=${RDS_PORT},localPortNumber=${TUNNEL_PORT}" || true

  # A tunnel that never opened will not open on the next try either.
  if [ $((SECONDS - STARTED)) -lt 30 ]; then
    echo "The tunnel closed right away. If the instance has just been replaced, retry in a minute." >&2
    exit 1
  fi
  echo "Tunnel closed, reopening it..."
done
