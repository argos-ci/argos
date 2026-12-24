import { tracingChannel } from "node:diagnostics_channel";
import * as Sentry from "@sentry/node";

import config from "@/config";
import logger from "@/logger";

import { isExpectedError } from "./expected-error";

const piiKeys = { deny: ["forwarded", "-ip", "remote-", "via", "-user"] };

/**
 * Sentry traces GraphQL operations from the `graphql:execute` channel, which
 * only graphql's `execute` publishes to. Apollo Server 6 and our subscriptions
 * run operations through lower-level functions, which publish the same events
 * to `graphql:execute:rootSelectionSet`. `execute` publishes to both, so an
 * operation run through it would be traced twice.
 */
function traceGraphQLOperations() {
  const execute = tracingChannel<object>("graphql:execute");
  tracingChannel<object>("graphql:execute:rootSelectionSet").subscribe({
    start: (event) => execute.start.runStores(event, () => {}),
    end: (event) => execute.end.publish(event),
    asyncStart: (event) => execute.asyncStart.publish(event),
    asyncEnd: (event) => execute.asyncEnd.publish(event),
    error: (event) => execute.error.publish(event),
  });
}

export function setup() {
  traceGraphQLOperations();
  Sentry.init({
    dsn: config.get("sentry.serverDsn"),
    environment: config.get("sentry.environment"),
    release: config.get("releaseVersion"),
    // What v10 collected without `sendDefaultPii`: its v11 replacement,
    // `dataCollection`, collects every category unless told otherwise.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: piiKeys, response: piiKeys },
      httpBodies: [],
      urlQueryParams: piiKeys,
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      // v10 attached the document with its literals redacted whatever
      // `sendDefaultPii` said, and never the variables.
      graphQL: { document: true, variables: false },
    },
    integrations: [Sentry.pinoIntegration()],
    tracesSampler(samplingContext) {
      const { attributes } = samplingContext;

      // Reduce sampling of "/github/event-handler", we have a ton. Match on
      // attributes: an incoming request's span is only named after its method
      // when the sampler runs.
      if (
        attributes["http.request.method"] === "POST" &&
        attributes["url.path"] === "/github/event-handler"
      ) {
        return samplingContext.inheritOrSampleWith(0.0001);
      }

      // We want to log every cron, they don't run often.
      if (samplingContext.name === "cron.run") {
        return samplingContext.inheritOrSampleWith(1);
      }

      // Else use the default sample rate.
      return samplingContext.inheritOrSampleWith(
        config.get("sentry.tracesSampleRate"),
      );
    },
    beforeSend(event, hint) {
      const error = hint.originalException;

      // Ignore suspended or IP-restricted GitHub installations, this is
      // expected and actionable by the user, not by us.
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error.code === "GITHUB_INSTALLATION_SUSPENDED" ||
          error.code === "GITHUB_IP_ALLOW_LIST")
      ) {
        return null;
      }

      if (isExpectedError(error)) {
        logger.info({ error, transaction: event.transaction }, error.message);
        return null;
      }

      return event;
    },
  });
}
