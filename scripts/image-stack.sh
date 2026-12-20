# Sourced by scripts/check-image.sh and scripts/dast-scan.sh: runs the
# production image the way ECS does (migrations, then the web and worker
# processes) against throwaway Postgres, Redis and RabbitMQ containers on a
# private network, so it runs the same in CI and next to a local dev stack,
# which it never touches.
#
# Set `prefix` before sourcing: it names the network and every container.
# Everything is removed on exit.

# Same versions as docker-compose.yml.
POSTGRES=postgres:18-alpine
REDIS=redis:6-alpine
RABBITMQ=rabbitmq:4.2-alpine

: "${prefix:?set prefix before sourcing image-stack.sh}"

stack_pull() {
  for service in "$POSTGRES" "$REDIS" "$RABBITMQ"; do
    docker pull --quiet "$service" >/dev/null &
  done
  wait
}

stack_cleanup() {
  docker rm -f "$prefix-postgres" "$prefix-redis" "$prefix-rabbitmq" \
    "$prefix-web" "$prefix-worker" >/dev/null 2>&1 || true
  docker network rm "$prefix" >/dev/null 2>&1 || true
}

# fail <message> [container]
fail() {
  echo "$(basename "$0"): $1" >&2
  if [ -n "${2:-}" ]; then
    docker logs "$prefix-$2" 2>&1 | tail -50 >&2
  fi
  exit 1
}

# wait_for <seconds> <command...>
wait_for() {
  local deadline=$((SECONDS + $1))
  shift
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < deadline)) || return 1
    sleep 0.2
  done
}

running() {
  [ "$(docker inspect -f '{{.State.Running}}' "$prefix-$1")" = true ]
}

# Placeholders for the secrets production injects that a process refuses to
# start without.
app=(
  --network "$prefix"
  -e NODE_ENV=production
  -e DATABASE_URL="postgresql://postgres@$prefix-postgres/postgres"
  -e REDIS_URL="redis://$prefix-redis:6379"
  -e AMQP_URL="amqp://$prefix-rabbitmq"
  -e ENCRYPTION_KEY=1111111111111111111111111111111111111111111111111111111111111111
  -e RESEND_API_KEY=re_placeholder
)

# stack_start <image>: starts Postgres, Redis and RabbitMQ, runs the
# migrations, and removes everything on exit.
stack_start() {
  trap stack_cleanup EXIT
  docker network create "$prefix" >/dev/null
  docker run -d --name "$prefix-postgres" --network "$prefix" \
    -e POSTGRES_HOST_AUTH_METHOD=trust "$POSTGRES" >/dev/null
  docker run -d --name "$prefix-redis" --network "$prefix" \
    "$REDIS" >/dev/null
  docker run -d --name "$prefix-rabbitmq" --network "$prefix" \
    "$RABBITMQ" >/dev/null

  # Over TCP: during initdb the server only listens on its socket, then
  # restarts.
  wait_for 60 docker exec "$prefix-postgres" pg_isready -h 127.0.0.1 ||
    fail "Postgres did not start" postgres

  echo "Migrations"
  docker run --rm "${app[@]}" "$1" scripts/release.sh ||
    fail "scripts/release.sh failed"
}

# stack_web <image> [docker run options...]
# Sets `web` to the URL the web process answers on from the host.
stack_web() {
  local image="$1"
  shift
  echo "Web process"
  docker run -d --name "$prefix-web" "${app[@]}" -p 127.0.0.1::4001 "$@" \
    "$image" ./apps/backend/bin/start.sh web >/dev/null
  web="http://$(docker port "$prefix-web" 4001 | head -1)"
  wait_for 60 curl -fsS "$web/health" || fail "web did not answer /health" web
}

# stack_worker <image>
stack_worker() {
  echo "Worker process"
  wait_for 60 docker exec "$prefix-rabbitmq" \
    rabbitmq-diagnostics -q check_port_connectivity ||
    fail "RabbitMQ did not start" rabbitmq
  docker run -d --name "$prefix-worker" "${app[@]}" \
    "$1" ./apps/backend/bin/start.sh worker >/dev/null
  # Every job logs "Initialize consuming" at startup and "Consuming queue" once
  # its consumer is attached, so equal counts mean every queue is served.
  consuming() {
    local logs initialized consuming
    logs=$(docker logs "$prefix-worker" 2>&1)
    initialized=$(grep -c '"msg":"Initialize consuming"' <<<"$logs" || true)
    consuming=$(grep -c '"msg":"Consuming queue"' <<<"$logs" || true)
    [ "$initialized" -gt 0 ] && [ "$consuming" -eq "$initialized" ]
  }
  wait_for 60 consuming || fail "worker did not consume every queue" worker
}
