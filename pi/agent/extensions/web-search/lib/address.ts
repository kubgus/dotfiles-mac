import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions } from "node:dns";
import { BlockList, isIP } from "node:net";

import { BLOCKED_V4, BLOCKED_V6 } from "../config.ts";

const blocked = new BlockList();
for (const [net, prefix] of BLOCKED_V4) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of BLOCKED_V6) blocked.addSubnet(net, prefix, "ipv6");

function isBlockedAddress(address: string, family: number): boolean {
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

export function lookupPublic(
  hostname: string,
  options: LookupAllOptions,
  callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void,
): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const denied = addresses.find((a) => isBlockedAddress(a.address, a.family));
    if (denied) return callback(new Error(`${hostname} resolves to non-public address ${denied.address}`), []);
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

export function parsePublicUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Only http and https URLs can be fetched, not ${url.protocol}`);
  }
  // Node skips the DNS lookup for IP literals, so check them here.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  if (family !== 0 && isBlockedAddress(host, family)) {
    throw new Error(`${host} is not a public address`);
  }
  return url;
}
