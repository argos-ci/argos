import type { LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, buildConnector } from "undici";

/**
 * Addresses a request to a URL someone else chose must never reach: loopback,
 * private networks, link-local (where cloud metadata services live), and the
 * reserved and translation ranges that can lead back to them.
 *
 * `::ffff:0:0/96` (IPv4-mapped) is left out on purpose: `BlockList` checks a
 * mapped address against the IPv4 rules already, and blocking that range
 * would also block every IPv4 address.
 */
const NON_PUBLIC_ADDRESSES = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, "ipv6");
}

/**
 * Whether an IP address is reachable on the public internet.
 */
export function checkIsPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) {
    return false;
  }
  return !NON_PUBLIC_ADDRESSES.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The IP address a URL hostname is written as, or `null` for a domain name.
 */
function getLiteralAddress(hostname: string): string | null {
  const unbracketed = hostname.replace(/^\[(.*)\]$/, "$1");
  return isIP(unbracketed) ? unbracketed : null;
}

/**
 * Whether a URL hostname can be public, judging by how it is written. A domain
 * name can still resolve to a private address, which `publicAgent` refuses.
 */
export function checkIsPublicHostname(input: string): boolean {
  const hostname = input.replace(/\.$/, "");
  const address = getLiteralAddress(hostname);
  return address
    ? checkIsPublicAddress(address)
    : hostname.includes(".") && !hostname.endsWith(".localhost");
}

export class NonPublicAddressError extends Error {}

const resolver = new Resolver({ timeout: 2_000, tries: 2 });

/**
 * Not `dns.lookup`: it holds one of the few threads of the process until the
 * name servers answer, and whoever chose the hostname can run ones that never
 * do.
 */
async function resolveAddresses(hostname: string): Promise<LookupAddress[]> {
  const [ipv4, ipv6] = await Promise.allSettled([
    resolver.resolve4(hostname),
    resolver.resolve6(hostname),
  ]);
  if (ipv4.status === "rejected" && ipv6.status === "rejected") {
    throw ipv4.reason;
  }
  return [
    ...(ipv4.status === "fulfilled" ? ipv4.value : []).map((address) => ({
      address,
      family: 4,
    })),
    ...(ipv6.status === "fulfilled" ? ipv6.value : []).map((address) => ({
      address,
      family: 6,
    })),
  ];
}

/**
 * Resolve a hostname, refusing it when any of its addresses is not public.
 *
 * Checked at connection time rather than before the request: a name resolved
 * twice can answer differently the second time (DNS rebinding), so the
 * address that is checked has to be the one the socket connects to.
 */
export function createPublicLookup(
  resolve: (hostname: string) => Promise<LookupAddress[]>,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        const [first] = addresses;
        if (
          !first ||
          !addresses.every(({ address }) => checkIsPublicAddress(address))
        ) {
          callback(
            new NonPublicAddressError(
              `${hostname} resolves to a non-public address`,
            ),
            [],
          );
        } else if (options.all) {
          callback(null, addresses);
        } else {
          callback(null, first.address, first.family);
        }
      },
      (error) => callback(error, []),
    );
  };
}

const connect = buildConnector({
  lookup: createPublicLookup(resolveAddresses),
});

/** Connects to public addresses only: for a URL someone else chose. */
export const publicAgent = new Agent({
  connect: (options, callback) => {
    // An IP address is connected to without a lookup.
    if (!checkIsPublicHostname(options.hostname)) {
      callback(
        new NonPublicAddressError(`${options.hostname} is not public`),
        null,
      );
      return;
    }
    connect(options, callback);
  },
  // A server can ask for its idle connection to stay open for up to this long.
  keepAliveMaxTimeout: 4_000,
});
