# Encryption key

Argos encrypts the secrets it stores: GitHub and GitLab tokens, Slack
installations, webhook URLs, SAML certificates and invite links. The key is
`ENCRYPTION_KEY`, which production reads from the AWS parameter
`/production/encryption_key`.

Rotate it once a year, and whenever someone who should not have it may have seen
it.

`ENCRYPTION_KEY` holds one key, or several separated by commas. The first one
encrypts, and all of them decrypt. A key is 64 hex characters. The app does not
start with a malformed one.

## Rotate the key

You need an AWS session (`aws login`) with administrator rights. Run the steps
in order, and don't merge to `main` in the meantime: a release replaces the
deployment a step waits for. Plan two hours, mostly waiting: three of the steps
deploy every server, up to 30 min each.

| Step                                         | `ENCRYPTION_KEY` | What it does                                                         |
| -------------------------------------------- | ---------------- | -------------------------------------------------------------------- |
| `scripts/rotate-encryption-key.sh check`     | `old`            | Checks that the current key decrypts every secret                    |
| `scripts/rotate-encryption-key.sh add`       | `old,new`        | Creates a key. Servers accept it, and still encrypt with the old one |
| `scripts/rotate-encryption-key.sh promote`   | `new,old`        | Servers encrypt with the new key                                     |
| `scripts/rotate-encryption-key.sh reencrypt` | `new,old`        | Encrypts every stored secret with the new key                        |
| `scripts/rotate-encryption-key.sh retire`    | `new`            | Checks that no secret uses the old key, then stops accepting it      |

`add` comes first because old and new servers run side by side during a
deployment: each has to read what the other writes.

Users notice nothing: sessions, integrations and invite links keep working.

## If a step fails

- **A deployment was rolled back.** The previous servers are still running, but
  a server that starts now reads the new value. Find out why the new ones
  stopped, then run `scripts/rotate-encryption-key.sh deploy` to deploy the same
  keys again. To go back instead, restore the previous value from the
  parameter's history, then run `deploy`.
- **A release replaced the deployment.** The release reads the same keys. Wait
  for it to finish, then run the next step.
- **`reencrypt` or `check` reports another key.** Run `reencrypt`. Running it
  again is safe: it only writes what still uses another key.
- **`check` reports unreadable secrets.** No key in the list encrypted them.
  Look for the key in the parameter's history, add it at the end of the list,
  then run `deploy` and `reencrypt`. During a rotation, `retire` drops it with
  the old key. Before `add`, which needs a single key, set the parameter back to
  the first key alone once `check` passes, and run `deploy`. If the key is lost,
  clear the values: their owners have to connect again.

## Record the rotation

Comment on the rotation's Linear issue with the date, who did it and the reason
(yearly, or the incident). The parameter's history backs it up: AWS keeps the
date and the author of each of the three changes.

```bash
aws ssm get-parameter-history --region us-east-1 \
  --name /production/encryption_key \
  --query 'Parameters[].[Version,LastModifiedDate,LastModifiedUser]' \
  --output table
```

## Review the rotation

Someone other than whoever rotated the key reviews it before the issue is
closed:

- The comment matches the parameter's history: three changes, on that date, by
  that person.
- `scripts/rotate-encryption-key.sh check` passes.
- The parameter holds a single key.

They say so on the issue, then create the issue of the next yearly rotation,
due a year later.

## The old key

Database backups made before the rotation still use the old key, and we keep
them for 14 days. The parameter's history keeps the key, so there is nothing to
save elsewhere. Don't delete the parameter: its history goes with it.

To restore one of these backups, add the old key at the end of the list, run
`deploy`, then `reencrypt`, then `retire`.

## After an incident

If the key leaked, start the rotation right away, at any hour. A key alone opens
nothing: it needs the database, or a backup, to go with it. So find out whether
the same person could read either.

If they could, rotating the key is not enough, because they can already decrypt
what they copied. Also replace the secrets themselves:

- Reset the invite links of every team, and cancel pending invites.
- Revoke GitHub, GitLab and Slack tokens, and have their owners connect again.
- Ask teams to replace their webhook URLs and secrets.

Backups made before the rotation stay readable with the leaked key for 14 days.
