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
# Caddy stands in for the load balancer (scripts/dast-Caddyfile): it answers
# as app.argos-ci.com and api.argos-ci.com on the private network, terminates
# TLS with a certificate of its own and sets `X-Forwarded-Proto`. Over plain HTTP the app redirects
# every request, and its CSP has the browser upgrade every asset to https.
#
# `--pull` only downloads the images, so CI can fetch them while the image
# builds.
set -euo pipefail

# Pinned, like the workflow's actions, and so that two months' results
# compare. Update both to the latest release now and then.
ZAP=ghcr.io/zaproxy/zaproxy:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c
CADDY=caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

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

stack_start "$image"
# Into the reports, not the log: the web process logs every request ZAP made.
trap 'docker logs "$prefix-web" >"$out/web-process.log" 2>&1
  docker rm -f "$prefix-tls" "$prefix-zap" >/dev/null 2>&1; stack_cleanup' EXIT
# The rate limits would answer most of the scan with 429. `API_BASE_URL` is
# the server the OpenAPI specification names.
stack_web "$image" --network-alias web \
  -e APP_RATE_LIMIT=1000000 -e API_RATE_LIMIT=1000000 \
  -e API_BASE_URL=https://api.argos-ci.com
stack_worker "$image"

docker run -d --name "$prefix-tls" --network "$prefix" \
  --network-alias app.argos-ci.com --network-alias api.argos-ci.com \
  -v "$root/scripts/dast-Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY" >/dev/null
tls_ready() {
  docker exec "$prefix-tls" \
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
}

# signed_in <scan>: whether the credentials of <scan> still work, to tell a
# scan that stayed signed in from one that lost them halfway (to a logout, a
# revoked API key or a deleted user).
signed_in() {
  if [ "$1" = rest ]; then
    curl -fsS -o /dev/null -H "Host: api.argos-ci.com" \
      -H "X-Forwarded-Proto: https" -H "Authorization: Bearer $api_key" \
      "$web/v2/accounts/dast-rest-team"
  else
    curl -fsS -H "Host: app.argos-ci.com" -H "X-Forwarded-Proto: https" \
      -H "Cookie: argos_session=$session" -H "X-Argos-CSRF: 1" \
      -H "Content-Type: application/json" -H "apollo-require-preflight: true" \
      --data '{"query":"{ me { id } }"}' "$web/graphql" |
      jq -e '.data.me.id != null'
  fi >/dev/null 2>&1 && echo yes || echo no
}

zap_options=(
  -config scanner.threadPerHost=4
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

# zap <name> <attack minutes> <minutes> <host> <auth header> <auth value>
#     <script> <args...>
# ZAP sends the credentials to <host> alone: the AJAX spider follows the
# sign-in links to GitHub, GitLab and Google.
# ZAP stops its attack after <attack minutes> and still writes its reports.
# That cap leaves out what ZAP does before (the spiders, the GraphQL schema),
# so <minutes> stops a run stuck there, with no report: keep it the larger.
# Exit codes 0 to 2 are a finished scan (pass, fail, warn), 3 is ZAP failing.
zap() {
  local name="$1" attack="$2" minutes="$3" host="$4" header="$5" value="$6"
  shift 6
  echo "ZAP $name"
  # The DOM XSS rule runs a browser per scan thread: with a thread per core
  # and Docker's 64 MB of shared memory, they take ZAP down.
  docker run -d --name "$prefix-zap" --network "$prefix" \
    -v "$out:/zap/wrk:rw" --shm-size=2g \
    -v "$root/scripts/dast-hooks.py:/zap/hooks.py:ro" \
    -e ZAP_AUTH_HEADER="$header" -e ZAP_AUTH_HEADER_VALUE="$value" \
    -e ZAP_AUTH_HEADER_SITE="$host" -e PYTHONUNBUFFERED=1 \
    "$ZAP" "$@" -I \
    -r "$name.html" -J "$name.json" -w "$name.md" \
    --hook=/zap/hooks.py \
    -z "${zap_options[*]} -config scanner.maxScanDurationInMins=$attack" >/dev/null
  local deadline=$((SECONDS + minutes * 60))
  while running zap && ((SECONDS < deadline)); do sleep 30; done
  docker logs "$prefix-zap" >"$out/$name.log" 2>&1
  if running zap; then
    docker rm -f "$prefix-zap" >/dev/null
    fail "ZAP $name stopped: still running after $minutes minutes, see $name.log"
  fi
  local status
  status=$(docker inspect -f '{{.State.ExitCode}}' "$prefix-zap")
  docker rm "$prefix-zap" >/dev/null
  ((status <= 2)) || fail "ZAP $name failed (exit $status), see $name.log"
  echo "$name: signed in at the end: $(signed_in "$name")" >>"$out/summary.txt"
}

{
  echo "Date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Image: $image"
  echo "ZAP: $(docker run --rm "$ZAP" sh -c 'ls /zap/zap-*.jar' | sed 's|.*/zap-||; s|\.jar||')"
} >"$out/summary.txt"

seed web
zap web 15 30 app.argos-ci.com Cookie "argos_session=$session; argos_logged_in=1" \
  zap-full-scan.py -t https://app.argos-ci.com/ -j -m 10

seed graphql
# Production turns introspection off.
docker run --rm "${app[@]}" -w /app/apps/backend "$image" \
  node dist/graphql/bin/print-schema.js >"$out/schema.gql"
zap graphql 90 120 app.argos-ci.com Cookie "argos_session=$session" \
  zap-api-scan.py -t https://app.argos-ci.com/graphql -f graphql --schema /zap/wrk/schema.gql

seed rest
# ZAP reads OpenAPI up to 3.1, and drops the servers of a 3.2 document.
curl -fsS -H "Host: api.argos-ci.com" -H "X-Forwarded-Proto: https" \
  "$web/v2/openapi.yaml" |
  sed 's/^openapi: 3\.2\.0$/openapi: 3.1.0/' >"$out/openapi.yaml"
grep -qx "openapi: 3.1.0" "$out/openapi.yaml" ||
  fail "openapi.yaml changed version: update its rewrite"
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
zap rest 45 60 api.argos-ci.com Authorization "Bearer $api_key" \
  zap-api-scan.py -t /zap/wrk/openapi.yaml -f openapi

running web || fail "web exited during the scan, see web-process.log"

# Out of scope: the third-party pages the AJAX spider reached. A false
# positive (scripts/dast-hooks.py) keeps its risk and gets "False Positive" as
# its confidence: counted apart.
echo "Alerts on app.argos-ci.com and api.argos-ci.com, by risk:" >>"$out/summary.txt"
jq -rs '[.[].site[] | select(.["@host"] | endswith(".argos-ci.com")) | .alerts[]
    | if .riskdesc | endswith("(False Positive)") then "False positive"
      else .riskdesc | split(" ")[0] end]
  | group_by(.) | map("  \(.[0]): \(length)") | .[]' \
  "$out"/{web,graphql,rest}.json >>"$out/summary.txt"
echo "dast-scan: reports in $out"
