import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { DEFAULT_MAX_CHARS } from "../config.ts";
import { confirmFetch } from "../lib/confirm.ts";
import { fetchPage } from "../lib/page.ts";
import { toHref } from "../lib/urls.ts";

export function registerWebFetch(pi: ExtensionAPI, knownUrls: Set<string>): void {
  const allowedHosts = new Set<string>();

  pi.registerTool({
    name: "web_fetch",
    label: "Web Fetch",
    description:
      "Download a public web page and return its readable text. Only public http and https addresses are allowed. " +
      "A URL that the user did not give and web_search did not return needs the user's approval.",
    promptSnippet: "Read the text of a public web page",
    parameters: Type.Object({
      url: Type.String({ description: "The http or https URL to read" }),
      max_chars: Type.Optional(
        Type.Integer({ minimum: 1000, maximum: 50_000, description: `Maximum characters to return, default ${DEFAULT_MAX_CHARS}` }),
      ),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const href = toHref(params.url);
      if (!href) {
        throw new Error(`${params.url} is not a valid URL`);
      }
      const { hostname } = new URL(href);
      if (!knownUrls.has(href) && !allowedHosts.has(hostname)) {
        const allowed = await confirmFetch(href, ctx, signal);
        if (allowed === "host") allowedHosts.add(hostname);
        if (allowed === "url") knownUrls.add(href);
      }
      const text = await fetchPage(params.url, params.max_chars ?? DEFAULT_MAX_CHARS, signal);
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
