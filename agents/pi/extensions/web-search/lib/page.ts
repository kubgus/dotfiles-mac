import { FETCH_TIMEOUT_MS, MAX_BODY_BYTES } from "../config.ts";
import { fenceUntrusted } from "./fence.ts";
import { htmlToText } from "./html.ts";
import { fetchPublic, readBody } from "./http.ts";
import { withTimeout } from "./timeout.ts";

const MIME = /^[a-z]+\/[a-z0-9.+-]{1,60}$/;
const META_BYTES = 2048;

// The page can name one that does not exist.
function toDecoder(charset: string): TextDecoder {
  try {
    return new TextDecoder(charset);
  } catch {
    return new TextDecoder();
  }
}

function decodeBody(body: Buffer, contentType: string): string {
  const pattern = /charset\s*=\s*["']?([\w-]+)/i;
  const start = body.toString("latin1", 0, META_BYTES);
  const charset = contentType.match(pattern)?.[1] ?? start.match(/<meta\s[^>]{0,200}>/gi)?.join().match(pattern)?.[1];
  return toDecoder(charset ?? "utf-8").decode(body);
}

function isTextType(mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    mime.endsWith("+xml") ||
    mime.endsWith("+json") ||
    ["application/json", "application/xml", "application/xhtml+xml"].includes(mime)
  );
}

export async function fetchPage(rawUrl: string, maxChars: number, signal?: AbortSignal): Promise<string> {
  const limit = withTimeout(signal, FETCH_TIMEOUT_MS);
  const { url, res } = await fetchPublic(rawUrl, limit);
  const status = res.statusCode ?? 0;
  const contentType = res.headers["content-type"] ?? "";
  const mime = contentType.split(";")[0].trim().toLowerCase();
  // An error is outside of the fence, so it takes no words from the server.
  if (status >= 400) {
    res.resume();
    throw new Error(`${url} answered ${status}`);
  }
  if (!isTextType(mime)) {
    res.resume();
    throw new Error(`${url} is ${MIME.test(mime) ? mime : "of unknown type"}, not a text page`);
  }

  const { body, truncated } = await readBody(res);
  // A connection that the limit cut can look like the end of the page.
  limit.throwIfAborted();
  const raw = decodeBody(body, contentType);
  const { title, text } = mime.includes("html") ? htmlToText(raw) : { title: "", text: raw };

  const cut = text.length > maxChars;
  const page = [title && `Title: ${title}`, cut ? text.slice(0, maxChars) : text].filter(Boolean).join("\n\n");
  const notes = [
    truncated && `[download stopped at ${MAX_BODY_BYTES} bytes]`,
    cut && `[text cut at ${maxChars} of ${text.length} characters]`,
  ].filter(Boolean);
  return [`URL: ${url.href}`, fenceUntrusted(page), ...notes].join("\n");
}
