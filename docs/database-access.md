# Database access

Production Postgres accepts no passwords. Every connection authenticates with
an RDS IAM token: signed locally from your AWS credentials, valid 15 minutes,
and checked only when the connection opens — an established session is never
interrupted by expiry.

Engineers connect as `argos_dev_ro`, which is read-only, through a tunnel that
AWS Session Manager opens from your machine. There is no VPN.

## Open the tunnel

Install the Session Manager plugin once:

```bash
brew install --cask session-manager-plugin
```

Then keep the tunnel running while you work with the database:

```bash
scripts/db-tunnel.sh
```

It forwards `127.0.0.1:5433` to the database and reopens the tunnel when AWS
closes it. Ctrl+C stops it. You need an AWS session (`aws login`) and the right
to start a Session Manager session, which administrators have.

Queries run as fast as on a direct connection, but a large result downloads at
about 0.6 MB/s. Narrow an export to the rows you need.

## psql

```bash
scripts/rds-token.sh --psql                       # connect
scripts/rds-token.sh --psql -c 'select now()'     # or run one statement
```

## TablePlus

Set the password field's dropdown to **Command Line** and point it at the
script:

```
/your-project-directory/argos/scripts/rds-token.sh --user argos_dev_ro
```

| Field    | Value          |
| -------- | -------------- |
| Host     | `127.0.0.1`    |
| Port     | `5433`         |
| User     | `argos_dev_ro` |
| Database | `argos`        |
| SSL mode | `REQUIRED`     |

TablePlus then mints a fresh token per connection, so nothing expires under
you. `Connection refused` means the tunnel is not open. Two other things have to
line up, and both fail as `password authentication failed`, which names neither:

- **User must equal `--user`.** A token is signed for one role and RDS rejects
  it for any other.
- **SSL mode must be `REQUIRED`.** RDS refuses IAM tokens in the clear.

If you need a token for something else, `scripts/rds-token.sh --raw` prints it
and nothing else.

## How the tunnel works

The tunnel goes through a small EC2 instance in the database's network, defined
in `infra/lib/database-tunnel-stack.ts`. The instance accepts no inbound
connection and cannot log in to Postgres: it forwards encrypted traffic, and
Postgres still checks your own token. AWS CloudTrail records who opens a tunnel.
