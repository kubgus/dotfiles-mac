import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { pipeline, type Readable } from "node:stream";
import zlib from "node:zlib";

import { MAX_BODY_BYTES, MAX_REDIRECTS, USER_AGENT } from "../config.ts";
import { lookupPublic, parsePublicUrl } from "./address.ts";

function requestOnce(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const client = url.protocol === "https:" ? https : http;
  const headers = {
    "user-agent": USER_AGENT,
    accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
    "accept-encoding": "gzip, deflate, br",
  };
  return new Promise((resolve, reject) => {
    const req = client.get(url, { headers, signal, lookup: lookupPublic as never }, resolve);
    req.on("error", reject);
  });
}

export async function fetchPublic(start: string, signal: AbortSignal) {
  let url = parsePublicUrl(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await requestOnce(url, signal);
    const status = res.statusCode ?? 0;
    const location = res.headers.location;
    if (status < 300 || status >= 400 || !location) return { url, res };
    res.resume();
    url = parsePublicUrl(new URL(location, url).href);
  }
  throw new Error(`More than ${MAX_REDIRECTS} redirects from ${start}`);
}

function decodeBody(res: IncomingMessage): Readable {
  const done = () => {};
  switch (res.headers["content-encoding"]) {
    case "gzip":
    case "x-gzip":
      return pipeline(res, zlib.createGunzip(), done);
    case "deflate":
      return pipeline(res, zlib.createInflate(), done);
    case "br":
      return pipeline(res, zlib.createBrotliDecompress(), done);
    default:
      return res;
  }
}

export async function readBody(res: IncomingMessage): Promise<{ body: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of decodeBody(res)) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_BODY_BYTES) {
      res.destroy();
      return { body: Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES), truncated: true };
    }
  }
  return { body: Buffer.concat(chunks), truncated: false };
}
