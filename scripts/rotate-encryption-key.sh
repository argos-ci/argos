#!/bin/bash
#
# Rotate the key that encrypts the secrets of the production database.
# docs/encryption-key.md says when to run each step.
#
#   scripts/rotate-encryption-key.sh check      # tell which key each secret uses
#   scripts/rotate-encryption-key.sh add        # accept a new key:    old,new
#   scripts/rotate-encryption-key.sh promote    # encrypt with it:     new,old
#   scripts/rotate-encryption-key.sh reencrypt  # move every secret to it
#   scripts/rotate-encryption-key.sh retire     # refuse the old key:  new
#   scripts/rotate-encryption-key.sh deploy     # deploy the keys again, unchanged
#
# It never prints a key.

set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
export AWS_REGION=us-east-1
PARAMETER=/production/encryption_key
CLUSTER=argos-production
SERVICES=(argos-app argos-worker)
TASK=argos-migrate
POLL_SECONDS="${POLL_SECONDS:-15}"
# Labels the version `add` started from: with two keys, only it tells which one
# is new.
START_LABEL=rotation-start

fail() {
  echo "rotate-encryption-key: $1" >&2
  exit 1
}

# read_keys <min> <max>: set KEYS, and fail unless their number is in the range.
read_keys() {
  local value
  value=$(aws ssm get-parameter --name "${PARAMETER}" --with-decryption \
    --query Parameter.Value --output text)
  IFS=, read -r -a KEYS <<<"${value}"
  if [ "${#KEYS[@]}" -lt "$1" ] || [ "${#KEYS[@]}" -gt "$2" ]; then
    fail "${PARAMETER} holds ${#KEYS[@]} key(s), so this is not the next step. See docs/encryption-key.md."
  fi
}

read_old_key() {
  aws ssm get-parameter --name "${PARAMETER}:${START_LABEL}" --with-decryption \
    --query Parameter.Value --output text
}

# Through stdin: an argument shows in the list of processes.
write_keys() {
  printf '{"Name":"%s","Type":"SecureString","Overwrite":true,"Value":"%s"}' \
    "${PARAMETER}" "$1" |
    aws ssm put-parameter --cli-input-json file:///dev/stdin \
      --query Version --output text >/dev/null
  echo "${PARAMETER} updated"
}

# ECS reads the parameter when a task starts, so every task has to be replaced.
deploy() {
  local service ids=() index
  for service in "${SERVICES[@]}"; do
    ids+=("$(aws ecs update-service --cluster "${CLUSTER}" \
      --service "${service}" --force-new-deployment \
      --query "service.deployments[?status=='PRIMARY'] | [0].id" --output text)")
  done
  for index in "${!SERVICES[@]}"; do
    wait_for_deployment "${SERVICES[${index}]}" "${ids[${index}]}"
  done
}

# wait_for_deployment <service> <deployment id>
#
# Not `aws ecs wait services-stable`: it gives up after 10 minutes, less than
# the worker takes, and succeeds when the deployment was rolled back.
wait_for_deployment() {
  local deployment id state count
  echo "Deploying $1, up to 30 min..."
  while true; do
    # Assigned first: a failing call in a here-string would not stop the script.
    deployment=$(aws ecs describe-services --cluster "${CLUSTER}" \
      --services "$1" \
      --query "services[0].[deployments[?status=='PRIMARY'] | [0].id, deployments[?status=='PRIMARY'] | [0].rolloutState, length(deployments)]" \
      --output text)
    read -r id state count <<<"${deployment}"
    if [ "${id}" != "$2" ] || [ "${state}" = FAILED ]; then
      fail "the deployment of $1 was rolled back, or replaced by a release. See \"If a step fails\" in docs/encryption-key.md."
    fi
    if [ "${state}" = COMPLETED ] && [ "${count}" = 1 ]; then
      echo "$1 deployed"
      return
    fi
    sleep "${POLL_SECONDS}"
  done
}

# run_task <message> [--check]: run the rotation command of the backend in
# production and print its report. Fails with the message unless every secret
# uses the first key.
run_task() {
  local network command arn task status exit_code reason
  network=$(aws ecs describe-services --cluster "${CLUSTER}" \
    --services argos-app --query 'services[0].networkConfiguration' \
    --output json)
  command='"node","apps/backend/dist/database/bin/rotate-encryption-key.js"'
  if [ -n "${2:-}" ]; then
    command="${command},\"$2\""
  fi
  arn=$(aws ecs run-task --cluster "${CLUSTER}" --task-definition "${TASK}" \
    --launch-type FARGATE --network-configuration "${network}" \
    --overrides "{\"containerOverrides\":[{\"name\":\"${TASK}\",\"command\":[${command}]}]}" \
    --query 'tasks[0].taskArn' --output text)
  [[ "${arn}" = arn:* ]] || fail "ECS did not start the task."
  echo "Running ${arn##*/}..."
  # Not `aws ecs wait tasks-stopped`: it gives up after 10 minutes.
  while true; do
    task=$(aws ecs describe-tasks --cluster "${CLUSTER}" --tasks "${arn}" \
      --query 'tasks[0].[lastStatus, containers[0].exitCode, stoppedReason]' \
      --output text)
    read -r status exit_code reason <<<"${task}"
    [ "${status}" != STOPPED ] || break
    sleep "${POLL_SECONDS}"
  done
  # No exit code, and no logs, when the container never started.
  [ "${exit_code}" != None ] || fail "the task stopped before the command ran: ${reason}"
  aws logs get-log-events --log-group-name "/ecs/${TASK}" \
    --log-stream-name "ecs/${TASK}/${arn##*/}" --start-from-head \
    --query 'events[].[message]' --output text
  [ "${exit_code}" = 0 ] || fail "$1"
}

usage() {
  echo "usage: scripts/rotate-encryption-key.sh <check|add|promote|reencrypt|retire|deploy>" >&2
  exit 1
}

[ $# -eq 1 ] || usage
case "$1" in
  check | add | promote | reencrypt | retire | deploy) ;;
  *) usage ;;
esac

"${SCRIPTS}/require-aws-session.sh"

case "$1" in
  check)
    run_task "some secrets do not use the first key." --check
    ;;
  add)
    read_keys 1 1
    aws ssm label-parameter-version --name "${PARAMETER}" \
      --labels "${START_LABEL}" >/dev/null
    write_keys "${KEYS[0]},$(openssl rand -hex 32)"
    deploy
    echo "Next: scripts/rotate-encryption-key.sh promote"
    ;;
  promote)
    read_keys 2 2
    old_key=$(read_old_key)
    [ "${KEYS[0]}" = "${old_key}" ] ||
      fail "the new key is already first. If its deployment did not finish, run deploy."
    write_keys "${KEYS[1]},${KEYS[0]}"
    deploy
    echo "Next: scripts/rotate-encryption-key.sh reencrypt"
    ;;
  reencrypt)
    run_task "some secrets do not use the first key. Do not retire the old one."
    echo "Next: scripts/rotate-encryption-key.sh retire"
    ;;
  retire)
    # More than two when a lost key was added back.
    read_keys 2 9
    old_key=$(read_old_key)
    [ "${KEYS[0]}" != "${old_key}" ] ||
      fail "the old key is still first. Run promote, then reencrypt."
    # A secret still encrypted with the old key is lost once it is refused.
    run_task "some secrets do not use the first key. Run reencrypt, then retry." --check
    write_keys "${KEYS[0]}"
    deploy
    echo "Rotated. Record it as docs/encryption-key.md says."
    ;;
  deploy)
    deploy
    ;;
esac
