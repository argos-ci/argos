import type { IncomingMessage, ServerResponse } from "node:http";
import express from "express";
import { strictTransportSecurity, xContentTypeOptions } from "helmet";
import { pinoHttp } from "pino-http";

import config from "@/config";
import logger from "@/logger";
import { mcpRouter } from "@/mcp/router";

import { installApiRouter } from "./api";
import { installAppRouter } from "./app-router";
import { trustProxyChain } from "./client-ip";
import { jsonErrorHandler } from "./middlewares/errorHandler";
import { subdomain } from "./util";

const redirectToHttps: express.RequestHandler = (req, res, next) => {
  const proto =
    req.headers["x-forwarded-proto"] ||
    req.headers["x-forwarded-protocol"] ||
    req.protocol;

  if (proto !== "https") {
    const host = req.headers.host || req.hostname;
    const secureUrl = `https://${host}${req.originalUrl}`;
    return res.redirect(302, secureUrl);
  }

  next();
};

export const createApp = async (): Promise<express.Express> => {
  const app = express();

  app.disable("x-powered-by");
  trustProxyChain(app);

  if (config.get("server.httpLogs")) {
    app.use(
      pinoHttp({
        logger,
        customLogLevel: (_req: IncomingMessage, res: ServerResponse, err) => {
          if (err || res.statusCode >= 500) {
            return "error";
          }
          if (res.statusCode >= 400) {
            return "warn";
          }
          return "debug";
        },
        customSuccessMessage: (req: IncomingMessage, res: ServerResponse) =>
          `${req.method} ${req.url} ${res.statusCode}`,
        customErrorMessage: (req: IncomingMessage, res: ServerResponse) =>
          `${req.method} ${req.url} ${res.statusCode}`,
        serializers: {
          req: (req: IncomingMessage) => ({
            method: req.method,
            url: req.url,
          }),
          res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
        },
      }),
    );
  }

  app.get("/health", (_req, res) => {
    res.sendStatus(200);
  });

  // Redirect from http to https
  if (config.get("server.secure") && config.get("server.httpsRedirect")) {
    app.use(redirectToHttps);
  }

  // On every response of every host, ahead of the routers: the app's own
  // headers come after its auth routes, so the OAuth redirects went without
  // them, and the API had none at all.
  app.use(strictTransportSecurity(), xContentTypeOptions());

  await installAppRouter(app);
  installApiRouter(app);
  app.use(subdomain(mcpRouter, "mcp"));

  app.use(jsonErrorHandler());

  return app;
};
