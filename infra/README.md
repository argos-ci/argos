# Argos infrastructure (CDK)

## Stacks

| Stack                                 | Region      | What it is                                                                  |
| ------------------------------------- | ----------- | --------------------------------------------------------------------------- |
| `argos-deployment-<stage>`            | `us-east-1` | Customer deployment hosting — `argos-ci.live`. S3 + DynamoDB + Lambda@Edge. |
| `argos-deployment-production-replica` | `eu-west-1` | Cross-region replica bucket for the above.                                  |
| `argos-assets-<stage>`                | `us-east-1` | Argos's **own** frontend assets — `assets.argos-ci.com`. S3 + CloudFront.   |
| `argos-public-files-<stage>`          | `us-east-1` | Uploads and public files — `public.argos-ci.com`. S3 + CloudFront.          |
| `argos-files-<stage>`                 | `us-east-1` | Screenshots, diffs and media — `files.argos-ci.com`. CloudFront + Lambda.   |
| `argos-test-reports-<stage>`          | `us-east-1` | Test reports uploaded from CI. S3 only, served to nobody.                   |
| `argos-database-tunnel-production`    | `us-east-1` | Engineers' way to the production database. One EC2 instance.                |

The two domains are unrelated and easy to confuse. `argos-ci.live` is a Route 53
zone in this account, so the deployment stack creates its own certificate and
DNS records. `argos-ci.com` is **not** in Route 53 — its DNS lives with an
external provider — so the assets stack creates neither, and both records are
made by hand once (see the runbook below).

## Why the assets stack exists

The app runs as several ECS tasks behind an ALB, and each task can only serve
the frontend build baked into its own image. During a rolling deploy the shell
served by a new task names content-hashed chunks the old tasks do not have, so
whichever task answers the asset request may 404 it. Worse, once the old tasks
are gone, any browser tab still holding the old shell can never load another
lazy route — and there are ~40 of them behind `lazy: () => import(...)`.

Both are the same bug: asset lifetime was tied to container lifetime. The assets
stack unties them. Its bucket is **append-only across deploys** — every recent
build's chunks stay reachable no matter which task answers, and rolling back to
an older image keeps working. Space is reclaimed out of band by a daily Lambda,
never by a deploy.

## Where configuration comes from

`scripts/app.ts` reads its stack props from one place: the SSM parameter
`/<stage>/cdk/config.json`. `-c stage=...` picks which one, and that is the only
context value the app takes.

There used to be two more sources — a 1Password item for local deploys and a set
of `-c` flags for throwaway synths. Two copies of one document meant editing it
twice, and they drifted: the development item was still missing the `assets`
block long after the assets stack shipped, so a local deploy failed on a document
CI had been reading correctly for months. You already need AWS credentials to
run `cdk deploy`, so reading the parameter costs nothing that was not already
required.

The document:

```jsonc
{
  "stage": "production",
  // argos-ci.live — the customer deployment zone, in Route 53
  "hostedZoneId": "Z0123456789ABCDEFGHIJ",
  "apiBaseUrl": "https://api.argos-ci.com",
  "appUrl": "https://app.argos-ci.com",
  // PEM P-256 public key matching the app's DEPLOYMENTS_ACCESS_TOKEN_PRIVATE_KEY
  "accessTokenPublicKey": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n",
  // The role of the app's ECS tasks. See "The app's AWS permissions".
  "appRoleArn": "arn:aws:iam::<ACCOUNT_ID>:role/ecsArgosTaskRole",
  // Development only, where the app runs with the access keys of a user
  "appUserArns": ["arn:aws:iam::<ACCOUNT_ID>:user/<APP_USER>"],

  "assets": {
    "domainName": "assets.argos-ci.com",
    // Issued by hand in us-east-1 — see step 2 below
    "certificateArn": "arn:aws:acm:us-east-1:<ACCOUNT_ID>:certificate/…",
    // Every origin the SPA is served from. Module scripts are always fetched
    // in CORS mode, so an origin missing here cannot boot the app at all.
    "allowedOrigins": ["https://app.argos-ci.com"],
    // The role release.yml assumes to sync assets — the existing AWS_ROLE_ARN
    // secret, NOT the new CDK role. Today that is GitHubActionsECRPush; to
    // confirm, list the roles trusting GitHub OIDC and pick the one that is
    // not argos-github-actions-cdk:
    //   aws iam list-roles --query \
    //     'Roles[?contains(to_string(AssumeRolePolicyDocument), `githubusercontent`)].RoleName'
    "uploaderRoleArns": ["arn:aws:iam::<ACCOUNT_ID>:role/GitHubActionsECRPush"],
  },

  "publicFiles": {
    // Optional, with `certificateArn`; without them the distribution's own
    // *.cloudfront.net name serves the files.
    "domainName": "public.argos-ci.com",
    "certificateArn": "arn:aws:acm:us-east-1:<ACCOUNT_ID>:certificate/…",
    // Origins the browser uploads from: S3 drops the response of a POST from
    // any other one, so the upload looks failed.
    "allowedOrigins": ["https://app.argos-ci.com"],
    // The same role. Development lists the developers.
    "appPrincipalArns": ["arn:aws:iam::<ACCOUNT_ID>:role/ecsArgosTaskRole"],
  },

  "testReports": {
    // Same as `publicFiles`. Development also lists the identity CI runs the
    // backend tests with: they upload to the development bucket.
    "appPrincipalArns": ["arn:aws:iam::<ACCOUNT_ID>:role/ecsArgosTaskRole"],
  },

  // Production only
  "databaseTunnel": {
    "vpcId": "vpc-…",
    // A public subnet in the database's own availability zone
    "subnetId": "subnet-…",
    "availabilityZone": "us-east-1d",
    // The security group of the RDS instance
    "databaseSecurityGroupId": "sg-…",
  },
}
```

> `testReports` and `databaseTunnel` are required in production, like
> `publicFiles`.

> `publicFiles` is required in production, for the same reason as `assets`,
> and optional elsewhere. A development stack needs `allowedOrigins` listing
> `https://app.argos-ci.dev:4002`.

> `assets` is optional, and development omits it: the frontend is served by Vite
> there, so the stack has nothing to serve. Production refuses to synth without
> it — dropping the block would take a live distribution out of the app without
> failing.

---

## One-time setup runbook

Everything below is done once. Steps 1–6 touch only new resources and change
nothing that is currently serving traffic. **Step 7 is the only irreversible-ish
one**, and it is explained there.

Have `aws` authenticated against the production account first:

```sh
aws sts get-caller-identity
```

Note the `Account` value — it is `<ACCOUNT_ID>` throughout.

### 1. Confirm the account is CDK-bootstrapped

The CDK role created in step 3 has no permissions of its own; it works by
assuming the bootstrap roles. If bootstrap is missing or old, nothing else
works.

```sh
aws ssm get-parameter --name /cdk-bootstrap/hnb659fds/version --region us-east-1 --query Parameter.Value --output text
aws ssm get-parameter --name /cdk-bootstrap/hnb659fds/version --region eu-west-1 --query Parameter.Value --output text
```

Both should print a version number (≥ 21). `us-east-1` carries the deployment
and assets stacks; `eu-west-1` carries the replica stack. A `ParameterNotFound`
means that region was never bootstrapped — run `pnpm --filter @argos/infra exec
cdk bootstrap aws://<ACCOUNT_ID>/<region>` before continuing.

### 2. Issue the certificate for `assets.argos-ci.com`

It **must** be in `us-east-1`: CloudFront only accepts certificates from that
region, whatever region the distribution actually serves from.

```sh
aws acm request-certificate \
  --domain-name assets.argos-ci.com \
  --validation-method DNS \
  --region us-east-1 \
  --query CertificateArn --output text
```

That prints the ARN. Now ask ACM which CNAME proves you own the name:

```sh
aws acm describe-certificate \
  --certificate-arn <CERT_ARN> \
  --region us-east-1 \
  --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
```

Create that `Name` → `Value` CNAME at whoever hosts `argos-ci.com` DNS. If that
is Cloudflare, set it to **DNS only** (grey cloud) — a proxied validation record
is rewritten and ACM never sees it.

Then block until it is issued (minutes, occasionally longer):

```sh
aws acm wait certificate-validated --certificate-arn <CERT_ARN> --region us-east-1
```

The certificate is created here rather than by CDK for a specific reason: a
DNS-validated certificate with no Route 53 zone makes CloudFormation sit and
wait for a human to add a record, and eventually time out. Issuing it once out
of band keeps every future `cdk deploy` non-interactive.

### 3. Create the GitHub OIDC role

First check whether the account already trusts GitHub's OIDC provider. It almost
certainly does — `release.yml` already authenticates this way — and creating a
second provider for the same URL fails the stack:

```sh
aws iam list-open-id-connect-providers
```

If `token.actions.githubusercontent.com` appears, leave `CreateOidcProvider` at
its `false` default:

```sh
aws cloudformation deploy \
  --stack-name argos-github-oidc-cdk-role \
  --template-file infra/bootstrap/github-oidc-cdk-role.yml \
  --capabilities CAPABILITY_NAMED_IAM \
  --region us-east-1
```

If it does **not** appear, add
`--parameter-overrides CreateOidcProvider=true` to that command.

Read the ARNs back out:

```sh
aws cloudformation describe-stacks \
  --stack-name argos-github-oidc-cdk-role \
  --region us-east-1 \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text
```

Store `RoleArn` as the **`CDK_AWS_ROLE_ARN`** repository secret and `DiffRoleArn`
as **`CDK_DIFF_AWS_ROLE_ARN`** (Settings → Secrets and variables → Actions).

**What the two roles can do.** A pull request runs `infra.yml` and `app.ts`
from its own branch, so the role it gets is effectively its author's. Hence two:

- `argos-github-actions-cdk` deploys. It holds `sts:AssumeRole` on
  `cdk-hnb659fds-*`, and through them whatever `cdk bootstrap` provisioned — by
  default an administrator CloudFormation execution role. It trusts
  `refs/heads/main` only.
- `argos-github-actions-cdk-diff` runs `cdk diff` on same-repo pull requests. It
  reads the config document and the `argos-*` stack templates, and assumes
  nothing: the bootstrap lookup role is `ReadOnlyAccess` over the whole account.

Fork PRs receive no token at all, which is why `infra.yml` also gates the diff
job on the head repository. Revoking CI's access later is deleting this one
stack.

### 4. Publish the config parameter

Write the JSON from [Where configuration comes from](#where-configuration-comes-from)
to a local file, then:

```sh
aws ssm put-parameter \
  --name /production/cdk/config.json \
  --type SecureString \
  --value file://config.json \
  --region us-east-1 \
  --overwrite
```

The document must hold no secret: the pull-request diff role reads it. With
`SecureString`, the default `alias/aws/ssm` key is used when `--key-id` is
omitted, and its key policy already allows any principal in the account to
decrypt via SSM — so neither role needs `kms:Decrypt`. If you point it at a
customer-managed key instead, you must add that permission to the roles.

Delete the local file afterwards.

Verify `app.ts` can read it — this synthesizes without deploying anything:

```sh
pnpm --filter @argos/infra exec cdk synth argos-assets-production -c stage=production
```

### 5. Deploy the assets stack

Deploy **only** this stack. `--all` would also push any drift in the deployment
stack, which is not what you want on the first CI-adjacent deploy:

```sh
pnpm --filter @argos/infra exec cdk deploy argos-assets-production -c stage=production
```

Nothing serves yet — the distribution exists but no DNS points at it. Note the
`DistributionDomainName` output (`dxxxxxxxxxxxxx.cloudfront.net`).

### 6. Point DNS at the distribution, and verify

Create `assets.argos-ci.com` → `<DistributionDomainName>` as a CNAME at the
external DNS provider. On Cloudflare, **DNS only** again — proxying would stack a
second CDN in front of CloudFront.

Once it propagates, upload a probe file and fetch it the way a browser will:

```sh
echo 'ok' | aws s3 cp - s3://argos-assets-production/assets/_probe.txt --cache-control "public, max-age=60"
```

```sh
curl -sSI -H 'Origin: https://app.argos-ci.com' https://assets.argos-ci.com/assets/_probe.txt
```

You are looking for three things:

- `HTTP/2 200` — DNS, the certificate and the origin access control all work.
- `access-control-allow-origin: https://app.argos-ci.com` — without this, module
  scripts fail to load even though the file is reachable.
- `cache-control: public, max-age=60` — proves object metadata is passed through.

Then clean up: `aws s3 rm s3://argos-assets-production/assets/_probe.txt`

### 7. Ship the app change

Only now merge the application PR.

This is the step to be careful with, because it is all-or-nothing:
`release.yml` sets `ASSETS_BASE_URL`, so from the first release after merge the
built HTML names `https://assets.argos-ci.com/...` for **every** script and
stylesheet. If the CDN were not live, that is a blank page, not a slow one —
which is exactly why steps 1–6 come first and end in a verification.

Watch the first release: the `assets` job must succeed **before** `deploy`
starts. That ordering is enforced by `needs: [build, migrate, assets]`, and it
is the guarantee that the CDN already holds the chunks the new shell names.

**Backing out** does not require undoing any of the above. Remove
`ASSETS_BASE_URL` from `release.yml` and release again: assets go back to being
served from the app origin, because the container never stopped serving
`apps/frontend/dist`. The bucket and distribution can stay up, unused.

---

## Day to day

- **Changing infra:** open a PR touching `infra/**`. `infra.yml` runs `cdk diff`
  against the live stacks and prints it in the job log. Merging to `main` runs
  `cdk deploy --all`.
- **Deploying by hand:** `pnpm --filter @argos/infra exec cdk deploy <stack> -c stage=production`
- **Changing config:** update the SSM parameter (step 4), then redeploy. Config
  is read at synth time, so a parameter change alone does nothing.

## The app's AWS permissions

In production the app, the workers and the migrations run with the ECS task role
`ecsArgosTaskRole`. The role was created by hand, and gets its permissions from
several places:

| What                                            | Where it is granted                                       |
| ----------------------------------------------- | --------------------------------------------------------- |
| Deployments (bucket and tables), custom domains | the deployment stack, through `appRoleArn`                |
| Public files, test reports                      | the policies of their buckets, through `appPrincipalArns` |
| Screenshots bucket, which predates CDK          | the `ArgosScreenshots` policy on the role, by hand        |
| Database login as `argos_iam`                   | the `rds-auth` policy on the role, by hand                |

The screenshots policy has no `s3:ListBucket`, so S3 answers a missing key with
a 403, which `nullIfMissing` (`apps/backend/src/storage/checkIfExists.ts`)
expects:

```sh
aws iam put-role-policy --role-name ecsArgosTaskRole --policy-name ArgosScreenshots --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject"],"Resource":"arn:aws:s3:::argos-ci-production-us-east-1/*"}]}'
```

Grant a new permission before releasing the code that needs it. The same 403
makes a permission the role lacks look like a file that was never uploaded.

## Public files stack

Browser uploads and the files the app serves by URL (team avatars), described
in `apps/backend/src/storage/public-files.ts`. CloudFront serves the bucket's
`public/` prefix only, at its root: `https://public.argos-ci.com/avatars/<id>.png`.

### One-time setup

1. Issue a certificate for `public.argos-ci.com` in `us-east-1` and validate
   it, exactly like step 2 of the runbook above.
2. Add the `publicFiles` block to `/<stage>/cdk/config.json` (step 4 above).
3. Deploy the stack on its own:

   ```sh
   pnpm --filter @argos/infra exec cdk deploy argos-public-files-production -c stage=production
   ```

4. Point `public.argos-ci.com` at the `DistributionDomainName` output with a
   CNAME at the external DNS provider (DNS only on Cloudflare).
5. Only then ship the app: `release.yml` sets `PUBLIC_FILES_BUCKET_NAME` and
   `PUBLIC_FILES_BASE_URL` (the `PublicFilesBaseUrl` output). The CSP is
   derived from them, so nothing else changes.

Check CORS once the stack is up. S3 answers a preflight with the origin only
when a rule allows it, and with a 403 otherwise:

```sh
curl -sS -o /dev/null -D - -X OPTIONS -H 'Origin: https://app.argos-ci.com' -H 'Access-Control-Request-Method: POST' https://argos-public-files-production.s3.us-east-1.amazonaws.com/ | grep -i -e '^HTTP' -e access-control-allow-origin
```

## Test reports stack

The test reports CI uploads, one gzipped CTRF file per shard, described in
`apps/backend/src/test-report/storage.ts`. The SDK uploads them with a presigned
POST the app signs, and the ingest job reads them back. Objects expire after
125 days, once the app has deleted the runs pointing at them.

### One-time setup

1. Add the `testReports` block to `/<stage>/cdk/config.json` (step 4 above),
   for development and production. Merging runs `cdk deploy --all`, which
   refuses to synth production without it.
2. Deploy the stack on its own:

   ```sh
   pnpm --filter @argos/infra exec cdk deploy argos-test-reports-production -c stage=production
   ```

3. Only then ship the app. Production reads `argos-test-reports-production`
   from `apps/backend/config/environments/production.json`.

## Database tunnel stack

The instance `scripts/db-tunnel.sh` goes through, described in
[docs/database-access.md](../docs/database-access.md). The stack also lets it in
through the database's security group, which is otherwise managed by hand.

To set it up, add the `databaseTunnel` block to `/production/cdk/config.json`
(step 4 above), then merge or deploy the stack on its own:

```sh
pnpm --filter @argos/infra exec cdk deploy argos-database-tunnel-production -c stage=production
```

Every deploy looks up the latest Amazon Linux image and replaces the instance
when there is a newer one. Open tunnels drop, and the script reads the new
instance from the stack's `InstanceId` output.

## Files CDN stack

`files.argos-ci.com` serves screenshots, diffs and media from the screenshots
buckets, resized and converted on request. It speaks the URL syntax of
ImageKit, which served it until December 2026 (`?tr=w-32,h-32,c-at_max,f-webp`,
`<video>/ik-thumbnail.jpg?tr=so-1`), because published URLs carry it: media
Markdown in customers' pull requests, copied links, Slack messages. Never drop
a parameter the app has emitted.

The first path segment picks the bucket (`/development/`, `/test/`, else the
root bucket), so one distribution serves every stage.

### How a request is answered

The viewer-request function (`cloudfront-functions/files-viewer-request.js`)
parses `tr`, sorts the request into a kind and picks its origin:

| Kind        | Request                              | Origin                                 |
| ----------- | ------------------------------------ | -------------------------------------- |
| `orig`      | `tr=orig-true`                       | the bucket                             |
| `video`     | a `.mp4`, `.webm` or `.mov`, no `tr` | the bucket                             |
| `auto`      | an image, no `tr`                    | the image Lambda (WebP), or the bucket |
| `transform` | resize, format, quality              | the image Lambda (sharp)               |
| `poster`    | `<video>/ik-thumbnail.jpg`           | the poster Lambda (ffmpeg, container)  |

Anything outside that syntax gets a 400, logged in the function's CloudWatch
log group (`/aws/cloudfront/function/<name>`, us-east-1). Browsers keep every
file a year: keys are content-addressed, so the bytes behind a URL never
change.

### Operations

Drop what the edge cached, after a bad image went out (browsers keep their
copies):

```sh
aws cloudfront create-invalidation --distribution-id <DistributionId> --paths '/*'
```

Grant a new bucket to the distribution (the buckets predate the stack, so CDK
cannot edit their policies):

```sh
node infra/scripts/grant-files-cdn.ts <bucket>
```

A new stage needs a `files` block in `/<stage>/cdk/config.json`
(`domainNames`, a us-east-1 `certificateArn` covering them, `buckets`), and
Docker running for the deploy (the poster function is a container image).

### How the domain moved

ImageKit's CloudFront distribution, in ImageKit's AWS account, held
`files.argos-ci.com`. CloudFront routes a request by the distribution that
holds its host name, whatever the DNS record points at, so pointing the CNAME
here moved nothing on its own. The name moved with
`aws cloudfront update-domain-association --domain files.argos-ci.com
--target-resource DistributionId=<DistributionId>`, after a TXT record
`_files.argos-ci.com` pointing at `DistributionDomainName` proved ownership.
It needed nothing from ImageKit. The same applies to any other name a vendor's
distribution holds.

## Deployment files replicas

The origin Lambda@Edge resolves every cache miss with a lookup in
`<stage>_deployment_files`. It runs in the region of the edge cache that took
the request, so outside `us-east-1` that lookup is a cross-region round trip.
`DEPLOYMENT_FILES_REPLICA_BY_EDGE_REGION` in `lib/deployment-stack.ts` lists the
edge regions that read a Global Tables replica instead, and which one. The
others read `us-east-1`. A replica miss or error is retried in `us-east-1`
before answering 404, since replication lags the write by about a second.

Add one region per deploy. The deploy returns while the new replica is still
`CREATING`, because seeding a copy of the production table can take longer than
CloudFormation waits for a custom resource. Wait until it is `ACTIVE` before
adding the next one:

```bash
aws dynamodb describe-table --table-name production_deployment_files --region us-east-1 --query 'Table.Replicas'
```

A replica is billed in its region: one replicated write per new row (about 7M
a month in production), storage beyond the region's free 25 GB, and once, a
restore-priced copy of the table to seed it.

## Deleting deployment content

The project purge (`apps/backend/src/deployment/purge.ts`) deletes the
deployments of a deleted project: their entries in `<stage>_deployment_files`,
and the `content/` objects no other deployment names, which it finds through the
table's `content_hash` index. Their entries in `<stage>_files` go too, so a later
deployment of the same bytes uploads them again.

Deploy this stack before the app release that purges deployments: until the
index exists, purging a project that has deployments fails and is retried on
every run.

The production bucket and its replica are versioned, so a deleted object stays
as a noncurrent version for 30 days before it expires.

## Custom domains (CloudFront SaaS Manager)

Customer domains are served by a **second** distribution in the deployment
stack, not by the wildcard one. A multi-tenant distribution runs in
`tenant-only` mode and cannot serve traffic on its own, so folding
`*.argos-ci.live` into it would mean turning every internal domain into a
tenant. The new distribution shares the wildcard's origin and its
viewer-request Lambda@Edge, so resolution, private-deployment auth and the
DynamoDB file lookup are the same code on both paths.

One **distribution tenant** exists per custom domain — never per project, because
CloudFront allows only one pending certificate request per tenant, and a second
domain added while the first is still validating would be rejected. Tenants are
created and deleted by the app through `CreateDistributionTenant`, not by CDK:
they are per-customer runtime state that would go stale in a template.

Certificates are **CloudFront-managed and HTTP-validated**
(`ValidationTokenHost: "cloudfront"`). That is what keeps the customer's side to
a single DNS record: once the domain resolves to the routing endpoint,
CloudFront answers the validation challenge itself, issues the certificate and
renews it from then on. No TXT record, no ACM call from our side.

### One-time setup

#### 1. Deploy the stack

```sh
pnpm --filter @argos/infra exec cdk deploy argos-deployment-production -c stage=production
```

Development is the same command against its own parameter, which omits the
`assets` block:

```sh
pnpm --filter @argos/infra exec cdk deploy argos-deployment-development -c stage=development
```

This adds `CustomDomainsConnectionGroup` and `CustomDomainsDistribution` and
changes nothing that is currently serving traffic — the wildcard distribution,
its certificate and its Route 53 record are untouched.

#### 2. Read the outputs

```sh
aws cloudformation describe-stacks --stack-name argos-deployment-production --region us-east-1 --query 'Stacks[0].Outputs[?starts_with(OutputKey, `CustomDomains`)]'
```

You need `CustomDomainsDistributionId` and `CustomDomainsConnectionGroupId`.
`CustomDomainsRoutingEndpoint` is the connection group's own hostname and is
informational: customers are pointed at `CustomDomainsTargetHost`
(`cname.<base domain>`) instead, a record this stack creates in front of it. The
app builds that same name from the same base domain in `getCustomDomainsTarget()`,
so the prefix cannot move on one side alone.

#### 3. Check the task role's tenant permissions

The app creates and deletes tenants, so the stack grants the statement in
`customDomainsPolicyStatement()` (`infra/lib/deployment-stack.ts`) to the ECS
task role in `appRoleArn`, and to the users in `appUserArns`.

The ACM actions are required even though nothing in this codebase calls ACM.
CloudFront requests the managed certificate **as the calling identity**, so
without them a tenant fails with "CloudFront cannot access the specified Amazon
ACM certificate for the operation: RequestCertificate".

#### 4. Set the app environment variables

Both ids are identifiers rather than secrets, so they go in the
`environment-variables:` block of the `deploy` job in
`.github/workflows/release.yml`, next to `API_BASE_URL` — not in SSM, and not by
hand in the console. That block is shared by the job's matrix, so the web task
and the worker both get them; the worker needs them because it runs the
reconcile cron.

```yaml
DEPLOYMENTS_CUSTOM_DOMAINS_DISTRIBUTION_ID=<CustomDomainsDistributionId>
DEPLOYMENTS_CUSTOM_DOMAINS_CONNECTION_GROUP_ID=<CustomDomainsConnectionGroupId>
```

Until both are set `checkIsCustomDomainsConfigured()` is false, the settings card
is hidden and the mutations refuse — the intended state for development and
self-hosted installs, and what makes this step the switch that turns the feature
on. It ships with a release rather than separately, so the stack can go out well
ahead of it.

#### 5. Verify end to end

Add a domain you control from a project's deployment settings, create the CNAME
it shows you, then watch it flip:

```sh
aws cloudfront get-distribution-tenant --identifier <TENANT_ID> --region us-east-1 --query 'DistributionTenant.Domains'
```

`Status: active` means the certificate is issued and CloudFront is serving it.
The app polls this every five minutes (`custom-domain-reconcile`), and the
"Check" button in the UI forces it immediately.

### Costs

Tenants are billed per month. One is deleted where its `project_domains` row
goes away — removing a domain, and deleting a project — and `deleteDomainTenant`
is idempotent so neither path wedges on a failed earlier attempt.

Losing the paid entitlement deliberately deletes nothing. An idle tenant costs
little, a team that resubscribes finds its domains where it left them, and
wiring deletion into the billing path trades a refund measured in cents against
the risk of destroying a customer's live domain on a webhook. If idle tenants
ever add up, the cheap fix is a sweep reconciling CloudFront's tenant list
against this table.

## Asset retention

Each release writes `manifests/<sha>.json` listing the keys it published. A
daily Lambda keeps the union of every manifest newer than 30 days and deletes
the rest.

It is deliberately **not** an S3 lifecycle rule. A chunk whose content is
unchanged keeps the same hash across builds, so `aws s3 sync` skips re-uploading
it and its S3 creation date never moves — a lifecycle rule would expire files
that today's HTML still references. Retention has to follow the age of the build
that last named a key, not the age of the object.

Two guards make it safe to run unattended, both covered by tests in
`lambda/purge-assets.test.ts`:

- If no manifest falls inside the window, it deletes nothing. An empty keep-set
  means "delete everything", and a listing failure is likelier than a genuinely
  idle month.
- It never deletes an object younger than a day. A release uploads its assets
  and _then_ writes its manifest; in that window the new chunks are referenced
  by nothing.

## Troubleshooting

**`Command "esbuild" not found` during synth or diff.** `NodejsFunction`
bundles by shelling out to `pnpm exec -- esbuild`, and it does so from the
**repository root**, because that is where the lockfile is. So `esbuild` is a
root `devDependency` even though only `infra/` uses it — declaring it in
`infra/package.json` would not put it on the path where CDK actually invokes it,
since `pnpm exec` searches upward, not downward. It is in knip's
`ignoreDependencies` for the same reason: nothing imports it, CDK spawns it.

**`cdk diff` fails on credentials in a PR.** Expected for fork PRs — they get no
OIDC token. The job is gated to same-repo PRs; a fork's infra change has to be
diffed by a maintainer.

**`Need to perform AWS calls but no credentials configured`.** The
`CDK_AWS_ROLE_ARN` or `CDK_DIFF_AWS_ROLE_ARN` secret is missing, or the trust
policy does not match. The deploy role's `sub` claim must be
`repo:argos-ci/argos:ref:refs/heads/main`, so a deploy dispatched from another
branch is refused; the diff role's is `repo:argos-ci/argos:pull_request`.

**Assets 404 from the CDN but exist in the bucket.** Under origin access control
the bucket grants only `s3:GetObject`, so S3 answers a _missing_ key with 403
rather than 404. A 403 here means the key is absent, not that permissions are
wrong.

**Browser reports a MIME type error for a script.** The app origin returns
`index.html` for unmatched paths. `app-router.ts` now 404s `/assets/*`
explicitly, so this should mean the CDN is not being used at all — check that
`ASSETS_BASE_URL` was set at image build time, not just at runtime.
