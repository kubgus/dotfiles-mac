import { FETCH_TIMEOUT_MS, MAX_BODY_BYTES } from "../config.ts";
import { fenceUntrusted } from "./fence.ts";
import { htmlToText } from "./html.ts";
import { fetchPublic, readBody } from "./http.ts";
import { withTimeout } from "./timeout.ts";

function isTextType(mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    mime.endsWith("+xml") ||
    mime.endsWith("+json") ||
    ["application/json", "application/xml", "application/xhtml+xml"].includes(mime)
  );
}

export async function fetchPage(rawUrl: string, maxChars: number, signal?: AbortSignal): Promise<string> {
  const { url, res } = await fetchPublic(rawUrl, withTimeout(signal, FETCH_TIMEOUT_MS));
  const status = res.statusCode ?? 0;
  const contentType = res.headers["content-type"] ?? "";
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (status >= 400) {
    res.resume();
    throw new Error(`${url} answered ${status} ${res.statusMessage ?? ""}`.trim());
  }
  if (!isTextType(mime)) {
    res.resume();
    throw new Error(`${url} is ${mime || "of unknown type"}, not a text page`);
  }

  const { body, truncated } = await readBody(res);
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  const raw = new TextDecoder(charset).decode(body);
  const { title, text } = mime.includes("html") ? htmlToText(raw) : { title: "", text: raw };

  const cut = text.length > maxChars;
  const page = [title && `Title: ${title}`, cut ? text.slice(0, maxChars) : text].filter(Boolean).join("\n\n");
  const notes = [
    truncated && `[download stopped at ${MAX_BODY_BYTES} bytes]`,
    cut && `[text cut at ${maxChars} of ${text.length} characters]`,
  ].filter(Boolean);
  return [`URL: ${url.href}`, fenceUntrusted(page), ...notes].join("\n");
}
