import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import config from "@/config";
import logger from "@/logger";

import { invalidateDeploymentCache } from "./invalidate";

describe("invalidateDeploymentCache", () => {
  const fetchMock = vi.fn();
  const originalZoneId = config.get("deployments.cloudflare.zoneId");
  const originalApiToken = config.get("deployments.cloudflare.apiToken");

  beforeEach(() => {
    config.set("deployments.cloudflare.zoneId", "zone-id");
    config.set("deployments.cloudflare.apiToken", "api-token");
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fetchMock.mockReset();
    config.set("deployments.cloudflare.zoneId", originalZoneId);
    config.set("deployments.cloudflare.apiToken", originalApiToken);
  });

  it("purges both full-domain and slug resolution URLs for full domains", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    await invalidateDeploymentCache("marketing.dev.argos-ci.live");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.cloudflare.com/client/v4/zones/zone-id/purge_cache",
      expect.objectContaining({
        body: JSON.stringify({
          files: [
            "https://api.argos-ci.dev:4001/v2/deployments/resolve/marketing.dev.argos-ci.live",
            "https://api.argos-ci.dev:4001/v2/deployments/resolve/marketing",
          ],
        }),
      }),
    );
  });

  it("retries a purge Cloudflare rejects", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ success: true }));

    await invalidateDeploymentCache("marketing.dev.argos-ci.live");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports Cloudflare's reason when it keeps rejecting the purge", async () => {
    const logError = vi.spyOn(logger, "error").mockReturnValue(undefined);
    fetchMock.mockImplementation(async () =>
      Response.json(
        { errors: [{ code: 10000, message: "Authentication error" }] },
        { status: 401 },
      ),
    );

    await invalidateDeploymentCache("marketing.dev.argos-ci.live");

    expect(logError).toHaveBeenCalledExactlyOnceWith(
      {
        alias: "marketing.dev.argos-ci.live",
        error: expect.objectContaining({
          message: expect.stringContaining("Authentication error"),
        }),
      },
      "Failed to purge the deployment cache",
    );
  });
});
