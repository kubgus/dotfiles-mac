// Settings for web_search and web_fetch, and the address ranges web_fetch refuses.
export const SEARXNG_URL = process.env.SEARXNG_URL ?? "http://127.0.0.1:8888";
export const SEARCH_TIMEOUT_MS = 15_000;
export const FETCH_TIMEOUT_MS = 20_000;
export const MAX_REDIRECTS = 5;
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
export const DEFAULT_MAX_CHARS = 15_000;
export const USER_AGENT = "Mozilla/5.0 (compatible; pi-web-fetch)";

export const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
// BlockList already applies the IPv4 rules to IPv4-mapped addresses (::ffff:a.b.c.d);
// a ::ffff:0:0/96 rule would match every IPv4 address. NAT64 can embed a private one.
// ::/96 holds ::, ::1 and the deprecated IPv4-compatible range (::a.b.c.d).
export const BLOCKED_V6: [string, number][] = [
  ["::", 96], ["64:ff9b::", 96],
  ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
];
