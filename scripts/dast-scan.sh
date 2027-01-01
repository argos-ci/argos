#!/bin/bash
#
# Runs OWASP ZAP against the production image, signed in: the web app (with a
# browser clicking through it), the GraphQL API and the REST API (with a valid
# request for each operation, apps/backend/src/dast). Writes the reports to
# <output-dir>. Its summary.txt counts the requests the app answered before the
# attack, and <scan>-coverage.txt lists the others: an attack on a refused
# request tests little behind the refusal.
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
app+=(
  # Resolves the names of the scan's network alone. The app would pass the
  # attack on to Stripe, GitHub and the others it calls.
  --dns 127.0.0.1
  # What most requests need to go through (scripts/dast-Caddyfile).
  -e RESEND_BASE_URL=http://email
  -e AWS_ENDPOINT_URL=http://s3.invalid -e AWS_SCREENSHOTS_BUCKET=screenshots
  -e AWS_ACCESS_KEY_ID=dast -e AWS_SECRET_ACCESS_KEY=dast
  # The server the OpenAPI specification names.
  -e API_BASE_URL=https://api.argos-ci.com
)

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
# The rate limits would answer most of the scan with 429.
stack_web "$image" --network-alias web \
  -e APP_RATE_LIMIT=1000000 -e API_RATE_LIMIT=1000000
stack_worker "$image"

docker run -d --name "$prefix-tls" --network "$prefix" \
  --network-alias app.argos-ci.com --network-alias api.argos-ci.com \
  --network-alias email --network-alias screenshots.s3.invalid \
  -v "$root/scripts/dast-Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY" >/dev/null
tls_ready() {
  docker exec "$prefix-tls" \
    wget -q --no-check-certificate -O /dev/null https://app.argos-ci.com/
}
wait_for 60 tls_ready || fail "Caddy did not proxy to the web process" tls

# seed <name>: a user, team, project, session and personal API key of its
# own for each scan, so an attack that deletes or revokes one leaves the
# next scan signed in. For an API, writes the requests to attack to
# <name>-openapi.json.
seed() {
  local seeded
  seeded=$(docker run --rm "${app[@]}" -w /app/apps/backend "$image" \
    node dist/database/bin/seed-dast.js "$1" | sed -n 's/^DAST_SEED //p')
  [ -n "$seeded" ] || fail "seed-dast.js printed no credentials"
  session=$(jq -r .sessionToken <<<"$seeded")
  api_key=$(jq -r .apiKey <<<"$seeded")
  project_api_key=$(jq -r .projectApiKey <<<"$seeded")
  project_id=$(jq -r .projectId <<<"$seeded")
  project_path=$(jq -r .projectPath <<<"$seeded")
  [ "$1" = web ] || jq .openapi <<<"$seeded" >"$out/$1-openapi.json"
}

# signed_in <scan>: whether the credentials of <scan> still reach its project,
# to tell a scan that kept its access from one that lost it halfway (to a
# logout, a revoked API key or a deleted project). By id for the browser, which
# submits every form and renames the project.
signed_in() {
  if [ "$1" = rest ]; then
    curl -fsS -o /dev/null -H "Host: api.argos-ci.com" \
      -H "X-Forwarded-Proto: https" -H "Authorization: Bearer $api_key" \
      "$web/v2/projects/$project_path"
  else
    curl -fsS -H "Host: app.argos-ci.com" -H "X-Forwarded-Proto: https" \
      -H "Cookie: argos_session=$session" -H "X-Argos-CSRF: 1" \
      -H "Content-Type: application/json" \
      --data "{\"query\":\"{ projectById(id: $project_id) { id } }\"}" "$web/graphql" |
      jq -e '.data.projectById.id != null'
  fi >/dev/null 2>&1 && echo yes || echo no
}

zap_options=(
  -config scanner.threadPerHost=4
  # ZAP's session database keeps every request and response. Its recovery
  # log doubles what it writes, and the disk fills before the scan ends.
  -config database.recoverylog=false
)

# zap <name> <attack minutes> <minutes> <script> <args...>
# dast-hooks.py adds the credentials to the requests.
# ZAP stops its attack after <attack minutes> and still writes its reports.
# That cap leaves out what ZAP does before (the spiders, the import),
# so <minutes> stops a run stuck there, with no report: keep it the larger.
# Exit codes 0 to 2 are a finished scan (pass, fail, warn), 3 is ZAP failing.
zap() {
  local name="$1" attack="$2" minutes="$3"
  shift 3
  echo "ZAP $name"
  # The DOM XSS rule runs a browser per scan thread: with a thread per core
  # and Docker's 64 MB of shared memory, they take ZAP down.
  docker run -d --name "$prefix-zap" --network "$prefix" \
    -v "$out:/zap/wrk:rw" --shm-size=2g \
    -v "$root/scripts/dast-hooks.py:/zap/hooks.py:ro" \
    -e SCAN_NAME="$name" -e SESSION="$session" -e API_KEY="$api_key" \
    -e PROJECT_API_KEY="$project_api_key" -e TEAM="${project_path%/*}" \
    -e PYTHONUNBUFFERED=1 \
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
  echo "$name: $(head -1 "$out/$name-coverage.txt")," \
    "signed in at the end: $(signed_in "$name")" >>"$out/summary.txt"
}

{
  echo "Date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Image: $image"
  echo "ZAP: $(docker run --rm "$ZAP" sh -c 'ls /zap/zap-*.jar' | sed 's|.*/zap-||; s|\.jar||')"
} >"$out/summary.txt"

# First: the made-up ids of the API scans are those of its rows, which they can
# neither read nor delete (SAMPLE_ID in apps/backend/src/dast/values.ts).
seed web
zap web 15 30 \
  zap-full-scan.py -t https://app.argos-ci.com/ -j -m 10

seed graphql
zap graphql 90 120 \
  zap-api-scan.py -t /zap/wrk/graphql-openapi.json -f openapi

seed rest
zap rest 45 60 \
  zap-api-scan.py -t /zap/wrk/rest-openapi.json -f openapi

running web || fail "web exited during the scan, see web-process.log"

# Out of scope: the third-party pages the browser reached. A false
# positive (scripts/dast-hooks.py) keeps its risk and gets "False Positive" as
# its confidence: counted apart.
echo "Alerts on app.argos-ci.com and api.argos-ci.com, by risk:" >>"$out/summary.txt"
jq -rs '[.[].site[] | select(.["@host"] | endswith(".argos-ci.com")) | .alerts[]
    | if .riskdesc | endswith("(False Positive)") then "False positive"
      else .riskdesc | split(" ")[0] end]
  | group_by(.) | map("  \(.[0]): \(length)") | .[]' \
  "$out"/{web,graphql,rest}.json >>"$out/summary.txt"
# Confirms or rules out an injection alert: ZAP only compares answers, which also
# change when another request writes, while an unescaped quote breaks the query.
echo "SQL syntax errors in the database: $(docker logs "$prefix-postgres" 2>&1 |
  grep -cE "ERROR: +(syntax error at|unterminated )")" >>"$out/summary.txt"
echo "dast-scan: reports in $out"
