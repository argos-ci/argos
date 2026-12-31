import type { LookupAddress } from "node:dns";
import { fetch } from "undici";
import { describe, expect, it } from "vitest";

import {
  checkIsPublicAddress,
  createPublicLookup,
  NonPublicAddressError,
  publicAgent,
} from "./public-network";

describe("checkIsPublicAddress", () => {
  it.each([
    ["8.8.8.8", true],
    ["1.1.1.1", true],
    ["2606:4700:4700::1111", true],
    ["::ffff:8.8.8.8", true],
    ["0.0.0.0", false],
    ["10.1.2.3", false],
    ["100.64.0.1", false],
    ["127.0.0.1", false],
    ["127.255.255.254", false],
    ["169.254.169.254", false],
    ["172.16.0.1", false],
    ["172.31.255.255", false],
    ["192.168.1.1", false],
    ["198.18.0.1", false],
    ["224.0.0.1", false],
    ["255.255.255.255", false],
    ["::", false],
    ["::1", false],
    ["::ffff:127.0.0.1", false],
    ["::ffff:169.254.169.254", false],
    ["64:ff9b::a9fe:a9fe", false],
    ["fc00::1", false],
    ["fd12:3456::1", false],
    ["fe80::1", false],
    ["ff02::1", false],
    ["2002:7f00:1::", false],
    ["not-an-ip", false],
  ])("%s → %s", (address, expected) => {
    expect(checkIsPublicAddress(address)).toBe(expected);
  });

  it("keeps the IPv4 ranges next to private ones public", () => {
    expect(checkIsPublicAddress("172.32.0.1")).toBe(true);
    expect(checkIsPublicAddress("11.0.0.1")).toBe(true);
    expect(checkIsPublicAddress("100.128.0.1")).toBe(true);
  });
});

describe("createPublicLookup", () => {
  function lookup(addresses: LookupAddress[], all: boolean) {
    return new Promise<string | LookupAddress[]>((resolve, reject) => {
      createPublicLookup(async () => addresses)(
        "app.example.com",
        { all },
        (error, address) => (error ? reject(error) : resolve(address)),
      );
    });
  }

  const PUBLIC = { address: "8.8.8.8", family: 4 };
  const PRIVATE = { address: "::1", family: 6 };

  it.each([true, false])(
    "refuses a name with a private address among others (all: %s)",
    async (all) => {
      await expect(lookup([PUBLIC, PRIVATE], all)).rejects.toBeInstanceOf(
        NonPublicAddressError,
      );
    },
  );

  it("answers with the addresses of a public name", async () => {
    await expect(lookup([PUBLIC], true)).resolves.toEqual([PUBLIC]);
    await expect(lookup([PUBLIC], false)).resolves.toBe(PUBLIC.address);
  });
});

describe("publicAgent", () => {
  it.each(["https://127.0.0.1/", "https://[::1]/", "https://localhost/"])(
    "does not connect to %s",
    async (url) => {
      await expect(
        fetch(url, { dispatcher: publicAgent }),
      ).rejects.toMatchObject({ cause: expect.any(NonPublicAddressError) });
    },
  );
});
