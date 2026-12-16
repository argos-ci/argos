# shellcheck shell=bash disable=SC2034
# Where the production database is, and the local port it is tunnelled to.
# Sourced by rds-token.sh and db-tunnel.sh. `.env.prod-ro` repeats the port.

RDS_HOST="${RDS_HOST:-argos-postgres.c1o45zoep0du.us-east-1.rds.amazonaws.com}"
RDS_PORT="${RDS_PORT:-5432}"
RDS_REGION="${RDS_REGION:-us-east-1}"
TUNNEL_PORT=5433
