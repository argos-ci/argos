import convict from "convict";
import dotenv from "dotenv";
import { z } from "zod";

import {
  resolveFromPackageRoot,
  resolveFromRepositoryRoot,
} from "../util/paths";
import { assertSafeDataTarget } from "./data-target";
import { loadDatabaseConfigFromURL } from "./database-url";
import {
  DEVELOPMENT_ENCRYPTION_KEY,
  hasDevelopmentEncryptionKey,
  parseEncryptionKeys,
} from "./encryption-keys";

const rootDotEnvPath = resolveFromRepositoryRoot(".env");

// Under ARGOS_TARGET=prod-ro the process reads production data, so the
// developer's `.env` (dev-app secrets, API keys…) must not bleed into it:
// everything that mode needs is injected explicitly by
// `op run --env-file=.env.prod-ro` (see `pnpm run dev:prod-ro`).
if (rootDotEnvPath && process.env["ARGOS_TARGET"] !== "prod-ro") {
  dotenv.config({
    path: rootDotEnvPath,
    quiet: true,
  });
}

const toStringArray = (value: string | string[]) => {
  if (Array.isArray(value)) {
    return value;
  }

  if (value === "") {
    return null;
  }

  return value.split(",");
};

convict.addFormat({
  name: "string-array",
  validate: (value) => {
    if (value === null) {
      return;
    }
    if (!Array.isArray(value)) {
      throw new Error("must be an array");
    }
    for (const item of value) {
      if (typeof item !== "string") {
        throw new Error("must be an array of strings");
      }
    }
  },
  coerce: toStringArray,
});

convict.addFormat({
  name: "optional-date-time",
  validate: (value) => {
    if (
      value !== "" &&
      !z.iso.datetime({ offset: true }).safeParse(value).success
    ) {
      throw new Error("must be a date and time, like 2027-02-01T00:00:00Z");
    }
  },
});

convict.addFormat({
  name: "encryption-keys",
  validate: (value: string) => {
    parseEncryptionKeys(value);
  },
  // `.env.example` lists the variable without a value.
  coerce: (value: string) => value || DEVELOPMENT_ENCRYPTION_KEY,
});

/**
 * Create the configuration object.
 */
export function createConfig() {
  const config = convict({
    env: {
      doc: "The application environment",
      format: ["production", "development", "test"],
      default: "development",
      env: "NODE_ENV",
    },
    target: {
      doc: "Which data the process points at. `prod-ro` runs local development against the production database through the read-only `argos_dev_ro` role and arms the guardrails: worker and migrations refuse to run, queues must be local, write-capable third-party credentials must be absent.",
      format: ["local", "prod-ro"],
      default: "local",
      env: "ARGOS_TARGET",
    },
    logLevel: {
      doc: "Log level",
      default: "warn",
      env: "LOG_LEVEL",
    },
    contactEmail: {
      doc: "The contact email",
      default: "contact@argos-ci.com",
    },
    trackNpmPackagesVersions: {
      doc: "Whether to track npm package versions.",
      format: Boolean,
      default: true,
      env: "TRACK_NPM_PACKAGE_VERSIONS",
    },
    samlTeamSlug: {
      doc: "The team account slug to auto-redirect to on login. Enables SSO-only login flow. Useful only for self-hosted.",
      format: String,
      default: "",
      env: "SAML_TEAM_SLUG",
    },
    server: {
      port: {
        doc: "The server port number",
        format: "port",
        default: 4001,
        env: "PORT",
      },
      httpLogs: {
        doc: "Whether to log HTTP requests via pino-http",
        format: Boolean,
        default: true,
      },
      url: {
        doc: "The user public url",
        format: String,
        default: "https://app.argos-ci.dev",
        env: "SERVER_URL",
      },
      secure: {
        doc: "Specify if the server is using https or not.",
        format: Boolean,
        default: false,
      },
      httpsRedirect: {
        doc: "Specify if an https redirection should occur.",
        format: Boolean,
        default: false,
      },
      wildcardDomains: {
        doc: "Domains that matches api and app.",
        format: "string-array",
        default: [] as string[],
        env: "WILDCARD_DOMAINS",
      },
    },
    session: {
      domain: {
        doc: "The domain where the cookie session is set.",
        format: String,
        default: "",
        env: "SESSION_DOMAIN",
      },
      secret: {
        doc: "This is the secret used to sign the session ID cookie.",
        format: String,
        default: "keyboard cat",
        env: "SERVER_SESSION_SECRET",
      },
    },
    webauthn: {
      rpId: {
        doc: "WebAuthn Relying Party id passkeys are bound to. Empty derives it from the hostname of `server.url`, which is what you want unless the app is served from a subdomain and passkeys should be scoped to the parent domain.",
        format: String,
        default: "",
        env: "WEBAUTHN_RP_ID",
      },
      origins: {
        doc: "Origins a passkey ceremony may be performed on, beyond `server.url` which is always allowed. Only useful alongside a parent-domain `rpId`: the authenticator will release a credential to any subdomain the rpId covers, so every subdomain the app is actually served from has to be listed here or the server rejects it.",
        format: "string-array",
        default: [] as string[],
        env: "WEBAUTHN_ORIGINS",
      },
    },
    encryption: {
      key: {
        doc: "32-byte (64 hex characters) keys used to encrypt sensitive columns at rest, separated by commas. The first one encrypts, all of them decrypt: see docs/encryption-key.md to rotate them. Must be overridden in production.",
        format: "encryption-keys",
        default: DEVELOPMENT_ENCRYPTION_KEY,
        env: "ENCRYPTION_KEY",
        // Keeps the value out of the error of an invalid one.
        sensitive: true,
      },
    },
    assets: {
      baseUrl: {
        doc: "Origin the content-hashed frontend assets are served from, e.g. `https://assets.argos-ci.com`. Empty serves them from the app origin itself, which is what development and the E2E build do. Set it here *and* as the `ASSETS_BASE_URL` build arg. The value is baked into the built HTML by Vite, and repeated here so the CSP can authorise it.",
        format: String,
        default: "",
        env: "ASSETS_BASE_URL",
      },
    },
    csp: {
      scriptSrc: {
        doc: "Content Security Policy script-src",
        format: Array,
        default: [],
        env: "CSP_SCRIPT_SRC",
      },
    },
    app: {
      rateLimit: {
        window: {
          doc: "Rate limit window in ms",
          format: "int",
          default: 1 * 60 * 1000, // 1 minute
        },
        limit: {
          doc: "Maximum number of requests",
          format: "int",
          default: 1000,
          env: "APP_RATE_LIMIT",
        },
      },
    },
    mcp: {
      baseUrl: {
        doc: "The MCP server base URL",
        format: String,
        default: "https://mcp.argos-ci.dev:4001",
        env: "MCP_BASE_URL",
      },
    },
    api: {
      baseUrl: {
        doc: "The API base URL",
        format: String,
        default: "https://api.argos-ci.dev:4001",
        env: "API_BASE_URL",
      },
      rateLimit: {
        window: {
          doc: "Rate limit window in ms",
          format: "int",
          default: 5 * 60 * 1000, // 5 minutes
        },
        limit: {
          doc: "Maximum number of requests",
          format: "int",
          default: 500,
          env: "API_RATE_LIMIT",
        },
        ciLimit: {
          doc: "Maximum number of requests to the endpoints the SDK calls from CI to upload builds and deployments, counted apart from `limit`",
          format: "int",
          default: 10000,
        },
        scimLimit: {
          doc: "Maximum number of SCIM requests per team, counted apart from `limit`: an Identity Provider's initial sync sends several requests per user",
          format: "int",
          default: 3000,
        },
      },
    },
    amqp: {
      url: {
        doc: "RabbitMQ url",
        format: String,
        default: "amqp://localhost",
        env: "AMQP_URL",
      },
      queuePrefix: {
        doc: "Queue prefix",
        format: String,
        default: "",
        env: "AMQP_QUEUE_PREFIX",
      },
    },
    resend: {
      apiKey: {
        doc: "Resend API Key",
        format: String,
        default: "",
        env: "RESEND_API_KEY",
      },
      webhookSecret: {
        doc: "Resend webhook secret",
        format: String,
        default: "development",
        env: "RESEND_WEBHOOK_SECRET",
      },
    },
    trufflehog: {
      publicKeys: {
        doc: "PEM public keys TruffleHog signs Secrets Revocation Program deliveries with, one or more concatenated. Published at https://labs.trufflehog.com/partner-revocation/public_key",
        format: String,
        default: [
          "-----BEGIN PUBLIC KEY-----",
          "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEhsTGPMKvLlzNL5mK1G63KabIWkV3",
          "zNtcMdQZNbrgv/9Tl1A5ZSfoD3pyEEUpK6EnDj5xbmrZC7Hju+fKcte/0g==",
          "-----END PUBLIC KEY-----",
        ].join("\n"),
        env: "TRUFFLEHOG_PUBLIC_KEYS",
      },
    },
    s3: {
      screenshotsBucket: {
        doc: "Bucket containing screenshots",
        format: String,
        default: "argos-ci-development",
        env: "AWS_SCREENSHOTS_BUCKET",
      },
      region: {
        doc: "AWS region for the S3 screenshots bucket",
        format: String,
        default: "eu-west-1",
        env: "S3_REGION",
      },
      publicImageBaseUrl: {
        doc: "Public URL for screenshots",
        format: String,
        default: "https://files.argos-ci.com/development/",
        env: "S3_PUBLIC_IMAGE_BASE_URL",
      },
    },
    publicFiles: {
      bucketName: {
        doc: "S3 bucket for files uploaded from the browser and files served to anyone with the URL (team avatars), created by the infra public files stack",
        format: String,
        default: "argos-public-files-development",
        env: "PUBLIC_FILES_BUCKET_NAME",
      },
      baseUrl: {
        doc: "URL public files are served from: the public files stack's CloudFront distribution. Empty serves them from the bucket through signed URLs.",
        format: String,
        default: "",
        env: "PUBLIC_FILES_BASE_URL",
      },
    },
    testReports: {
      enabled: {
        doc: "Accept test reports. Off, the API answers that it does not accept them and the SDK skips the upload, so their volume can be stopped without an SDK release.",
        format: Boolean,
        default: true,
        env: "TEST_REPORTS_ENABLED",
      },
      durationsEnabled: {
        doc: "Serve test durations to balance shards. Off, the API answers without durations and CI keeps the runner's own sharding, so the reads can be stopped without an SDK release.",
        format: Boolean,
        default: true,
        env: "TEST_DURATIONS_ENABLED",
      },
      bucketName: {
        doc: "S3 bucket for test reports, created by the infra test reports stack",
        format: String,
        default: "argos-test-reports-development",
        env: "TEST_REPORTS_BUCKET_NAME",
      },
      billingStartDate: {
        doc: "When test minutes start being counted and billed, like `2027-02-01T00:00:00Z`. Runs that started before are never counted, so set a date in the future: a run analyzed before this is deployed is not counted either. Empty, nothing is counted.",
        format: "optional-date-time",
        default: "",
        env: "TEST_MINUTES_BILLING_START_DATE",
      },
    },
    github: {
      appId: {
        doc: "App ID",
        format: String,
        default: "",
        env: "GITHUB_APP_ID",
      },
      privateKey: {
        doc: "Private key",
        format: String,
        default: "",
        env: "GITHUB_APP_PRIVATE_KEY",
      },
      clientId: {
        doc: "Client ID",
        format: String,
        default: "",
        env: "GITHUB_CLIENT_ID",
      },
      clientSecret: {
        doc: "Client Secret",
        format: String,
        default: "",
        env: "GITHUB_CLIENT_SECRET",
      },
      appUrl: {
        format: String,
        default: "https://github.com/apps/argos-ci-dev",
        env: "GITHUB_APP_URL",
      },
      webhookSecret: {
        format: String,
        default: "development",
        env: "GITHUB_WEBHOOK_SECRET",
      },
      fallbackWebhookSecret: {
        format: String,
        default: "",
        env: "GITHUB_WEBHOOK_FALLBACK_SECRET",
      },
      marketplaceUrl: {
        doc: "GitHub Marketplace URL",
        format: String,
        default: "https://github.com/marketplace/argos-ci",
        env: "GITHUB_MARKETPLACE_URL",
      },
      proxyUrl: {
        doc: "Proxy URL",
        format: String,
        default: "",
        env: "GITHUB_PROXY_URL",
      },
      retryDelay: {
        doc: "Milliseconds before retrying a GitHub request that failed with a server or network error. Doubles on each retry.",
        format: "nat",
        default: 1000,
      },
      proxyIpAddresses: {
        doc: "Public IP addresses GitHub sees on requests sent through the proxy, which teams with Static IP add to their IP allow list",
        format: "string-array",
        default: [] as string[],
        env: "GITHUB_PROXY_IP_ADDRESSES",
      },
    },
    githubLight: {
      appId: {
        doc: "App ID",
        format: String,
        default: "",
        env: "GITHUB_LIGHT_APP_ID",
      },
      appUrl: {
        format: String,
        default: "https://github.com/apps/argos-ci-light-dev",
        env: "GITHUB_LIGHT_APP_URL",
      },
      privateKey: {
        doc: "Private key",
        format: String,
        default: "",
        env: "GITHUB_LIGHT_APP_PRIVATE_KEY",
      },
      webhookSecret: {
        format: String,
        default: "development",
        env: "GITHUB_LIGHT_WEBHOOK_SECRET",
      },
      fallbackWebhookSecret: {
        format: String,
        default: "",
        env: "GITHUB_LIGHT_WEBHOOK_FALLBACK_SECRET",
      },
    },
    origin: {
      appId: {
        doc: "Grok Origin app ID (`app_…`), also the JWT issuer and key ID",
        format: String,
        default: "",
        env: "ORIGIN_APP_ID",
      },
      privateKey: {
        doc: "Ed25519 private key (PKCS#8 PEM) paired with a registered app signing key",
        format: String,
        default: "",
        env: "ORIGIN_APP_PRIVATE_KEY",
      },
      apiBaseUrl: {
        format: String,
        default: "https://api.cursor.com/v1/origin",
        env: "ORIGIN_API_BASE_URL",
      },
      issuer: {
        doc: "`iss` claim Origin puts in installation receipts. Its own setting rather than the API base URL: pointing the client at a proxy or a regional host must not change the identity Argos verifies against",
        format: String,
        default: "https://api.cursor.com/v1/origin",
        env: "ORIGIN_ISSUER",
      },
      installUrl: {
        doc: "Consent page a workspace admin is sent to install the app",
        format: String,
        default: "https://cursor.com/codebase/apps/install",
        env: "ORIGIN_INSTALL_URL",
      },
      webUrl: {
        doc: "Base URL of the Origin web UI, repositories live under `{webUrl}/{owner}/{repo}`",
        format: String,
        default: "https://cursor.com/codebase",
        env: "ORIGIN_WEB_URL",
      },
    },
    gitlab: {
      appId: {
        doc: "App ID",
        format: String,
        default: "",
        env: "GITLAB_APP_ID",
      },
      appSecret: {
        doc: "App Secret",
        format: String,
        default: "",
        env: "GITLAB_APP_SECRET",
      },
      argosAuthSecret: {
        format: String,
        default: "",
        env: "GITLAB_ARGOS_AUTH_SECRET",
      },
    },
    stripe: {
      url: {
        doc: "Stripe URL",
        format: String,
        default: "https://billing.stripe.com/p/login/test_4gw02U4MgaLvcZWeUU",
        env: "STRIPE_URL",
      },
      apiKey: {
        doc: "Stripe API key",
        format: String,
        default: "no-api-key",
        env: "STRIPE_API_KEY",
      },
      pricingTableId: {
        doc: "Stripe pricing table ID",
        format: String,
        default: "prctbl_1MFJlUHOD9RpIFZd8XYehmWL",
      },
      publishableKey: {
        doc: "Stripe publishable key",
        format: String,
        default: "pk_test_vdUpuf2Ep9SR8GIfLJYltyCk",
      },
      webhookSecret: {
        doc: "Stripe webhook endpoint secret",
        format: String,
        env: "STRIPE_WEBHOOK_SECRET",
        default: "whsec_XXX",
      },
      githubSSOProductId: {
        doc: "GitHub SSO Stripe product ID",
        format: String,
        env: "GITHUB_SSO_STRIPE_PRODUCT_ID",
        default: "prod_PZKO1PwFyJfJyU",
      },
      samlSSOProductId: {
        doc: "SAML SSO Stripe product ID",
        format: String,
        env: "SAML_SSO_STRIPE_PRODUCT_ID",
        default: "prod_UvaZbxEF2tntAv",
      },
      staticIpProductId: {
        doc: "Static IP Stripe product ID",
        format: String,
        env: "STATIC_IP_STRIPE_PRODUCT_ID",
        default: "prod_VNLHBijok5sjll",
      },
      screenshotProductId: {
        doc: "Additional screenshots Stripe product ID",
        format: String,
        env: "SCREENSHOT_STRIPE_PRODUCT_ID",
        default: "prod_T1xmrvvRAED02k",
      },
      storybookScreenshotProductId: {
        doc: "Additional Storybook screenshots Stripe product ID",
        format: String,
        env: "STORYBOOK_SCREENSHOT_STRIPE_PRODUCT_ID",
        default: "prod_T1xnaWwaZSXRm3",
      },
    },
    redis: {
      url: {
        doc: "Redis url",
        format: String,
        default: "redis://localhost:6380/1",
        env: "REDIS_URL",
      },
    },
    releaseVersion: {
      doc: "Sentry release version",
      format: String,
      default: "dev",
      env: "SENTRY_RELEASE_VERSION",
    },
    sentry: {
      environment: {
        doc: "Sentry environment",
        format: String,
        default: "development",
        env: "NODE_ENV",
      },
      clientDsn: {
        doc: "Sentry client DSN",
        format: String,
        default: "",
        env: "SENTRY_CLIENT_DSN",
      },
      serverDsn: {
        doc: "Sentry server DSN",
        format: String,
        default: "",
        env: "SENTRY_SERVER_DSN",
      },
      tracesSampleRate: {
        doc: "Sentry traces sample rate",
        format: Number,
        default: 1,
        env: "SENTRY_TRACES_SAMPLE_RATE",
      },
      cspReportUri: {
        doc: "CSP report URI",
        format: String,
        default: "",
        env: "SENTRY_CSP_REPORT_URI",
      },
    },
    pg: {
      migrations: {
        directory: {
          doc: "Migrations directory",
          format: String,
          default: resolveFromPackageRoot("db/migrations"),
        },
      },
      pool: {
        // Zero, not Knex's historical 2: a minimum is held open for the life of
        // the process, so every task would pin that many of the database's
        // connection slots while idle, and tasks scale out where slots do not.
        min: {
          doc: "Minimum connections per pool",
          format: Number,
          default: 0,
          env: "PG_POOL_MIN",
        },
        max: {
          doc: "Maximum connections per pool",
          format: Number,
          default: 6,
          env: "PG_POOL_MAX",
        },
      },
      connection: {
        host: {
          doc: "Postgres user",
          format: String,
          default: "127.0.0.1",
        },
        user: {
          doc: "Postgres user",
          format: String,
          default: "postgres",
        },
        password: {
          doc: "Postgres password",
          format: String,
          default: "",
        },
        database: {
          doc: "Postgres database",
          format: String,
          default: "development",
        },
        ssl: {
          doc: "SSL connection",
          format: Boolean,
          default: false,
        },
        port: {
          doc: "Port",
          format: Number,
          default: 5432,
        },
        tunnelPort: {
          doc: "Local port of the Session Manager tunnel to the RDS instance (`scripts/db-tunnel.sh`), 0 to connect to it directly.",
          format: "port",
          default: 0,
          env: "PG_TUNNEL_PORT",
        },
        iamAuth: {
          doc: "Authenticate with short-lived RDS IAM tokens instead of a password. The Postgres role must have `rds_iam` granted, and the process needs AWS credentials (e.g. `aws login`).",
          format: Boolean,
          default: false,
          env: "PG_IAM_AUTH",
        },
      },
    },
    discord: {
      webhookUrl: {
        doc: "Discord Webhook URL",
        format: String,
        default: "",
        env: "DISCORD_WEBHOOK_URL",
      },
    },
    google: {
      clientId: {
        doc: "Google client ID",
        format: String,
        default: "",
        env: "GOOGLE_CLIENT_ID",
      },
      clientSecret: {
        doc: "Google client secret",
        format: String,
        default: "",
        env: "GOOGLE_CLIENT_SECRET",
      },
    },
    slack: {
      clientId: {
        doc: "Slack client ID",
        format: String,
        default: "",
        env: "SLACK_CLIENT_ID",
      },
      clientSecret: {
        doc: "Slack client secret",
        format: String,
        default: "",
        env: "SLACK_CLIENT_SECRET",
      },
      signingSecret: {
        doc: "Slack signing secret",
        format: String,
        default: "",
        env: "SLACK_SIGNING_SECRET",
      },
      stateSecret: {
        doc: "Slack state secret",
        format: String,
        default: "",
        env: "SLACK_STATE_SECRET",
      },
    },
    deployments: {
      bucketName: {
        doc: "S3 bucket for deployments",
        format: String,
        default: "argos-deployments-development",
        env: "DEPLOYMENTS_BUCKET_NAME",
      },
      baseDomain: {
        doc: "Base domain for Deployment previews",
        format: String,
        default: "dev.argos-ci.live",
        env: "DEPLOYMENTS_BASE_DOMAIN",
      },
      cloudflare: {
        zoneId: {
          doc: "Cloudflare zone ID used to purge deployment resolution cache",
          format: String,
          default: "",
          env: "DEPLOYMENTS_CLOUDFLARE_ZONE_ID",
        },
        apiToken: {
          doc: "Cloudflare API token used to purge deployment resolution cache",
          format: String,
          default: "",
          env: "DEPLOYMENTS_CLOUDFLARE_API_TOKEN",
        },
      },
      accessTokenPrivateKey: {
        doc: "PEM P-256 private key that signs deployment access JWTs (ES256). The alias edge lambda verifies them with the matching public key.",
        format: String,
        default: "",
        env: "DEPLOYMENTS_ACCESS_TOKEN_PRIVATE_KEY",
      },
      customDomains: {
        distributionId: {
          doc: "CloudFront multi-tenant distribution that serves customer custom domains. Empty disables custom domains.",
          format: String,
          default: "",
          env: "DEPLOYMENTS_CUSTOM_DOMAINS_DISTRIBUTION_ID",
        },
        connectionGroupId: {
          doc: "CloudFront connection group whose routing endpoint customers point their DNS at.",
          format: String,
          default: "",
          env: "DEPLOYMENTS_CUSTOM_DOMAINS_CONNECTION_GROUP_ID",
        },
      },
    },
    webhooks: {
      allowPrivateNetwork: {
        doc: "Let webhooks target loopback and private addresses over plain HTTP, for tests and local development. Never enable it in production: any account admin could then make Argos call internal services.",
        format: Boolean,
        default: false,
        env: "WEBHOOKS_ALLOW_PRIVATE_NETWORK",
      },
    },
    dynamodb: {
      endpoint: {
        doc: "DynamoDB endpoint (for local development)",
        format: String,
        default: "",
        env: "DYNAMODB_ENDPOINT",
      },
      stage: {
        doc: "Stage prefix for DynamoDB tables",
        format: String,
        default: "development",
        env: "DYNAMODB_STAGE",
      },
    },
    sqids: {
      // Use a custom alphabet to avoid ambiguous characters.
      // This alphabet is URL-safe and case-insensitive.
      // This alphabet should never change, as it would break existing IDs.
      alphabet: {
        doc: "Custom alphabet for Sqids",
        format: String,
        default: "FN5LTPGRW98EB2X3ZYHDCU0AS7KJQV64MO1I",
        env: "SQIDS_ALPHABET",
      },
    },
  });

  const env = config.get("env");
  config.loadFile(resolveFromPackageRoot(`config/environments/${env}.json`));

  config.set(
    "github.privateKey",
    config.get("github.privateKey").replace(/\\n/g, "\n"),
  );
  config.set(
    "origin.privateKey",
    config.get("origin.privateKey").replace(/\\n/g, "\n"),
  );

  if (process.env["APP_DATABASE_URL"]) {
    loadDatabaseConfigFromURL(process.env["APP_DATABASE_URL"], config);
  } else if (process.env["DATABASE_URL"]) {
    loadDatabaseConfigFromURL(process.env["DATABASE_URL"], config);
  }

  // Applied after the URL so it overrides the database it carries. Integration
  // tests use it to point each worker at its own database without having to
  // rebuild the whole connection URL.
  const pgDatabase = process.env["PG_DATABASE"];
  if (pgDatabase) {
    config.set("pg.connection.database", pgDatabase);
  }

  config.validate();

  // The development key is public, so secrets encrypted with it are as good as
  // plaintext, and accepting it to decrypt lets anyone forge a stored value.
  if (
    config.get("env") === "production" &&
    hasDevelopmentEncryptionKey(config.get("encryption.key"))
  ) {
    throw new Error(
      "ENCRYPTION_KEY must be set in production, without the development key.",
    );
  }

  // Credentials that write *outside* Postgres, so the read-only role cannot
  // fence them. "Set" means overridden from the schema default.
  const writeCapableSecrets = (
    [
      ["RESEND_API_KEY", "resend.apiKey"],
      ["STRIPE_API_KEY", "stripe.apiKey"],
      ["GITHUB_APP_PRIVATE_KEY", "github.privateKey"],
      ["GITHUB_LIGHT_APP_PRIVATE_KEY", "githubLight.privateKey"],
      ["ORIGIN_APP_PRIVATE_KEY", "origin.privateKey"],
      ["GITLAB_APP_SECRET", "gitlab.appSecret"],
      ["GOOGLE_CLIENT_SECRET", "google.clientSecret"],
      ["SLACK_CLIENT_SECRET", "slack.clientSecret"],
      ["SLACK_SIGNING_SECRET", "slack.signingSecret"],
      ["DISCORD_WEBHOOK_URL", "discord.webhookUrl"],
    ] as const
  )
    .filter(([, path]) => config.get(path) !== config.default(path))
    .map(([name]) => name);

  assertSafeDataTarget({
    target: config.get("target"),
    env: config.get("env"),
    pgHost: config.get("pg.connection.host"),
    pgUser: config.get("pg.connection.user"),
    redisUrl: config.get("redis.url"),
    amqpUrl: config.get("amqp.url"),
    writeCapableSecrets,
  });

  return config;
}

export type Config = ReturnType<typeof createConfig>;

export default createConfig();
