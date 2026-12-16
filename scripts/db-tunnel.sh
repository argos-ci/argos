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
# The tunnel carries no credentials: each connection still logs in with an RDS
# IAM token, see scripts/rds-token.sh.

set -euo pipefail

PATH="/opt/homebrew/bin:/usr/local/bin:${PATH}"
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
  -h | --help)
    awk 'NR>1 && /^#/ { sub(/^# ?/, ""); print; next } NR>1 { exit }' "$0"
    exit 0
    ;;
  *)
    echo "unknown argument: $1" >&2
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
  "${SCRIPTS}/require-aws-session.sh"

  # Looked up every time: deploying the stack can replace the instance.
  INSTANCE_ID=$(aws ec2 describe-instances \
    --region "${RDS_REGION}" \
    --filters "Name=tag:Name,Values=argos-database-tunnel-production" \
      "Name=instance-state-name,Values=running" \
    --query 'sort_by(Reservations[].Instances[], &LaunchTime)[-1].InstanceId' \
    --output text)
  if [ "${INSTANCE_ID}" = "None" ]; then
    echo "No running instance named argos-database-tunnel-production." >&2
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
