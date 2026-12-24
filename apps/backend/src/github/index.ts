import type { RestEndpointMethodTypes } from "@octokit/rest";

export * from "./auth";
export * from "./client";
export * from "./comment";
export * from "./error";
export * from "./static-ip";

/** @public */
export type GhApiRepository =
  RestEndpointMethodTypes["apps"]["listReposAccessibleToInstallation"]["response"]["data"]["repositories"][number];
/** @public */
export type GhApiInstallation =
  RestEndpointMethodTypes["apps"]["getInstallation"]["response"]["data"];
