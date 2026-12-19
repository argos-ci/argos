#!/bin/bash
#
# Runs OWASP ZAP against the production image, signed in: the web app (with
# its AJAX spider), the REST API from its OpenAPI specification and the
# GraphQL API from its schema. Writes the reports to <output-dir>.
#
# Usage: scripts/dast-scan.sh <image> <output-dir>
#
# Nothing about the findings goes to stdout: the repository is public, and so
# are the logs of its workflows. ZAP's own output goes to <output-dir> with the
# reports.
#
# Caddy stands in for the load balancer: it answers as app.argos-ci.com and
# api.argos-ci.com on the private network, terminates TLS with a certificate
# of its own and sets `X-Forwarded-Proto`. Over plain HTTP the app redirects
# every request, and its CSP has the browser upgrade every asset to https.
#
# `--pull` only downloads the images, so CI can fetch them while the image
# builds.
set -euo pipefail

ZAP=ghcr.io/zaproxy/zaproxy:stable
CADDY=caddy:2-alpine

root="$(cd "$(dirname "$0")/.." && pwd)"
prefix="argos-dast-$$"
source "$root/scripts/image-stack.sh"

if [ "${1:-}" = "--pull" ]; then
  docker pull --quiet "$ZAP" >/dev/null &
  docker pull --quiet "$CADDY" >/dev/null &
  stack_pull
  exit 0
fi

image="${1:?usage: scripts/dast-scan.sh <image> <output-dir> | --pull}"
out="${2:?usage: scripts/dast-scan.sh <image> <output-dir> | --pull}"

mkdir -p "$out"
out="$(cd "$out" && pwd)"
# ZAP runs as its own user, which owns nothing on the host.
chmod 777 "$out"

stack_migrate "$image"
# Into the reports, not the log: the web process logs every request ZAP made.
trap 'docker logs "$prefix-web" >"$out/web-process.log" 2>&1
  docker rm -f "$prefix-tls" "$prefix-zap" >/dev/null 2>&1; stack_cleanup' EXIT
# The rate limits would answer most of the scan with 429.
stack_web "$image" -e APP_RATE_LIMIT=1000000 -e API_RATE_LIMIT=1000000
stack_worker "$image"

docker run -d --name "$prefix-tls" --network "$prefix" \
  --network-alias app.argos-ci.com --network-alias api.argos-ci.com \
  -e UPSTREAM="$prefix-web:4001" "$CADDY" sh -c '
    printf "app.argos-ci.com, api.argos-ci.com {\n tls internal\n reverse_proxy {\$UPSTREAM}\n}\n" \
      >/etc/caddy/Caddyfile
    exec caddy run --config /etc/caddy/Caddyfile' >/dev/null
tls_ready() {
  docker run --rm --network "$prefix" "$CADDY" \
    wget -q --no-check-certificate -O /dev/null https://app.argos-ci.com/
}
wait_for 60 tls_ready || fail "Caddy did not proxy to the web process" tls

# seed <name>: a user, team, project, session and personal API key of its
# own for each scan, so an attack that deletes or revokes one leaves the
# next scan signed in. Sets `session` and `api_key`.
seed() {
  local credentials
  credentials=$(docker run --rm "${app[@]}" -w /app/apps/backend "$image" \
    node dist/database/bin/seed-dast.js "$1" | sed -n 's/^DAST_CREDENTIALS //p')
  [ -n "$credentials" ] || fail "seed-dast.js printed no credentials"
  session=$(jq -r .sessionToken <<<"$credentials")
  api_key=$(jq -r .apiKey <<<"$credentials")
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    echo "::add-mask::$session"
    echo "::add-mask::$api_key"
  fi
}

# signed_in: whether the session still answers `me`, to tell a scan that
# stayed signed in from one that lost its session halfway (to a logout, or a
# deleted user).
signed_in() {
  curl -fsS -H "Host: app.argos-ci.com" -H "X-Forwarded-Proto: https" \
    -H "Cookie: argos_session=$session" -H "X-Argos-CSRF: 1" \
    -H "Content-Type: application/json" -H "apollo-require-preflight: true" \
    --data '{"query":"{ me { id } }"}' "$web/graphql" |
    jq -e '.data.me.id != null' >/dev/null 2>&1 && echo yes || echo no
}

zap_options=(
  -config scanner.threadPerHost=4
  -config scanner.maxScanDurationInMins=90
  # ZAP's session database keeps every request and response. Its recovery
  # log doubles what it writes, and the disk fills before the scan ends.
  -config database.recoverylog=false
  # By default ZAP sends the schema as one query per leaf field, nested up to
  # ten levels, each twice: inline and with variables. On our schema that is
  # hours of requests before the attack starts, and gigabytes of responses.
  # One query per root field still gives every argument to the attack.
  -config graphql.querySplitType=ROOT_FIELD
  -config graphql.argsType=INLINE
  -config graphql.maxQueryDepth=3
  -config graphql.maxAdditionalQueryDepth=2
  # The header the app sends with every GraphQL request, which the API
  # requires on a cookie-authenticated one (middlewares/csrf.ts). Without it,
  # every request ZAP writes itself is a 403.
  -config "replacer.full_list(0).description=csrf"
  -config "replacer.full_list(0).enabled=true"
  -config "replacer.full_list(0).matchtype=REQ_HEADER"
  -config "replacer.full_list(0).matchstr=X-Argos-CSRF"
  -config "replacer.full_list(0).regex=false"
  -config "replacer.full_list(0).replacement=1"
)

# unhealthy: why the scan cannot go on, or nothing. A full disk crashes
# Postgres into a loop of recoveries, and ZAP then waits on a dead app until
# the job times out.
unhealthy() {
  local free
  free=$(docker exec "$prefix-postgres" df -Pk / | awk 'NR == 2 { print $4 }')
  if ((free < 2 * 1024 * 1024)); then
    echo "less than 2 GB of disk left"
  elif ! running web; then
    echo "the web process exited"
  elif ! docker exec "$prefix-postgres" pg_isready -h 127.0.0.1 >/dev/null; then
    echo "Postgres stopped accepting connections"
  elif ! curl -fsS -m 30 -o /dev/null "$web/health"; then
    echo "the web process stopped answering"
  fi
}

# zap <name> <minutes> <host> <auth header> <auth value> <script> <args...>
# ZAP sends the credentials to <host> alone: the AJAX spider follows the
# sign-in links to GitHub, GitLab and Google.
# `scanner.maxScanDurationInMins` caps the active scan only, not the requests
# ZAP sends before it (the whole GraphQL schema), hence <minutes> for the run.
# Exit codes 0 to 2 are a finished scan (pass, fail, warn), 3 is ZAP failing.
zap() {
  local name="$1" minutes="$2" host="$3" header="$4" value="$5"
  shift 5
  echo "ZAP $name"
  # The DOM XSS rule runs a browser per scan thread: with a thread per core
  # and Docker's 64 MB of shared memory, they take ZAP down.
  docker run -d --name "$prefix-zap" --network "$prefix" \
    -v "$out:/zap/wrk:rw" --shm-size=2g \
    -e ZAP_AUTH_HEADER="$header" -e ZAP_AUTH_HEADER_VALUE="$value" \
    -e ZAP_AUTH_HEADER_SITE="$host" -e PYTHONUNBUFFERED=1 \
    "$ZAP" "$@" -I \
    -r "$name.html" -J "$name.json" -w "$name.md" \
    --hook=/zap/wrk/hooks.py \
    -z "${zap_options[*]}" >/dev/null
  local deadline=$((SECONDS + minutes * 60)) problem="" strikes=0
  while running zap; do
    if ((SECONDS > deadline)); then
      problem="still running after $minutes minutes"
      break
    fi
    # Three checks in a row: a busy web process can miss one.
    problem=$(unhealthy)
    if [ -z "$problem" ]; then
      strikes=0
    elif ((++strikes == 3)); then
      break
    fi
    sleep 30
  done
  docker logs "$prefix-zap" >"$out/$name.log" 2>&1
  if running zap; then
    docker rm -f "$prefix-zap" >/dev/null
    fail "ZAP $name stopped: $problem, see $name.log"
  fi
  local status
  status=$(docker inspect -f '{{.State.ExitCode}}' "$prefix-zap")
  docker rm "$prefix-zap" >/dev/null
  ((status <= 2)) || fail "ZAP $name failed (exit $status), see $name.log"
  echo "$name: signed in at the end: $(signed_in)" >>"$out/summary.txt"
}

cp "$root/scripts/dast-hooks.py" "$out/hooks.py"
{
  echo "Date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Image: $image"
  echo "ZAP: $(docker run --rm "$ZAP" sh -c 'ls /zap/zap-*.jar' | sed 's|.*/zap-||; s|\.jar||')"
} >"$out/summary.txt"

seed web
zap web 30 app.argos-ci.com Cookie "argos_session=$session; argos_logged_in=1" \
  zap-full-scan.py -t https://app.argos-ci.com/ -j -m 10

seed graphql
# Production turns introspection off.
docker run --rm "${app[@]}" -w /app/apps/backend "$image" \
  node dist/graphql/bin/print-schema.js >"$out/schema.gql"
zap graphql 120 app.argos-ci.com Cookie "argos_session=$session" \
  zap-api-scan.py -t https://app.argos-ci.com/graphql -f graphql --schema /zap/wrk/schema.gql

seed rest
# ZAP reads OpenAPI up to 3.1, and drops the servers of a 3.2 document. The
# server URL comes from the image's config, not from the host scanned here.
curl -fsS -H "Host: api.argos-ci.com" -H "X-Forwarded-Proto: https" \
  "$web/v2/openapi.yaml" |
  sed -e 's/^openapi: 3\.2\.0$/openapi: 3.1.0/' \
    -e 's|^  - url: https://.*/v2$|  - url: https://api.argos-ci.com/v2|' \
    >"$out/openapi.yaml"
grep -qx "openapi: 3.1.0" "$out/openapi.yaml" &&
  grep -qx "  - url: https://api.argos-ci.com/v2" "$out/openapi.yaml" ||
  fail "openapi.yaml changed shape: update its rewrite"
# The OpenAPI import fills path parameters from ZAP's form handler, or with
# placeholders ("owner", "project") the API answers 401 and 404 before any of
# its code runs. These name what `seed rest` created; build 6 has changes.
i=0
for field in owner=dast-rest-team accountSlug=dast-rest-team \
  project=dast-project buildNumber=6; do
  zap_options+=(
    -config "formhandler.fields.field($i).fieldId=${field%%=*}"
    -config "formhandler.fields.field($i).value=${field#*=}"
    -config "formhandler.fields.field($i).enabled=true"
  )
  i=$((i + 1))
done
zap rest 60 api.argos-ci.com Authorization "Bearer $api_key" \
  zap-api-scan.py -t /zap/wrk/openapi.yaml -f openapi

running web || fail "web exited during the scan, see web-process.log"

# Out of scope: the third-party pages the AJAX spider reached.
echo "Alerts on app.argos-ci.com and api.argos-ci.com, by risk:" >>"$out/summary.txt"
jq -rs '[.[].site[] | select(.["@host"] | endswith(".argos-ci.com")) | .alerts[]]
  | group_by(.riskdesc | split(" ")[0])
  | map("  \(.[0].riskdesc | split(" ")[0]): \(length)") | .[]' \
  "$out"/{web,graphql,rest}.json >>"$out/summary.txt"
rm -r "$out/hooks.py" "$out/__pycache__"
echo "dast-scan: reports in $out"
