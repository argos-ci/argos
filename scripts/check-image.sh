#!/bin/bash
#
# Runs the production image the way ECS does — migrations, then the web and
# worker processes — and fails on anything the image is missing.
#
# Usage: scripts/check-image.sh <image>
#        scripts/check-image.sh --pull
#
# `--pull` only downloads the services, so CI can fetch them while the
# image builds.
#
# The containers come from scripts/image-stack.sh.
set -euo pipefail

prefix="argos-check-image-$$"
source "$(dirname "$0")/image-stack.sh"

if [ "${1:-}" = "--pull" ]; then
  stack_pull
  exit 0
fi

image="${1:?usage: scripts/check-image.sh <image> | --pull}"

stack_start "$image"

# Runs once a year, so nothing else would notice it broke.
echo "Encryption key rotation"
report=$(docker run --rm "${app[@]}" "$image" \
  node apps/backend/dist/database/bin/rotate-encryption-key.js) ||
  fail "rotate-encryption-key.js failed: ${report}"

stack_web "$image"
for path in / /robots.txt; do
  curl -fsS -o /dev/null -H "Host: app.argos-ci.com" \
    -H "X-Forwarded-Proto: https" "$web$path" ||
    fail "web did not serve $path" web
done
curl -fsS -H "Host: app.argos-ci.com" -H "X-Forwarded-Proto: https" \
  -H "Content-Type: application/json" -H "apollo-require-preflight: true" \
  --data '{"query":"{ me { id } }"}' "$web/graphql" | grep -q '"data"' ||
  fail "web did not answer a GraphQL query" web

stack_worker "$image"
running web || fail "web exited" web
running worker || fail "worker exited" worker

# Diffing only loads its native binaries when a job runs, so nothing above
# reaches them.
echo "Diff binaries"
docker run --rm -w /app/apps/backend "$image" node --input-type=module -e '
  import { diff, fingerprintDiff } from "@argos-ci/iris";
  import sharp from "sharp";

  const image = (background) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background } }).png();
  await image("#f00").toFile("/tmp/base.png");
  await image("#00f").toFile("/tmp/head.png");
  const result = await diff("/tmp/base.png", "/tmp/head.png", { output: "/tmp/diff.png" });
  if (result.diffPixels !== 64 || !result.fingerprint) {
    throw new Error(`unexpected iris result: ${JSON.stringify(result)}`);
  }
  if ((await fingerprintDiff("/tmp/diff.png")) !== result.fingerprint) {
    throw new Error("the stored mask does not fingerprint the same");
  }
' || fail "diff binaries failed"

echo "check-image: $image OK"
