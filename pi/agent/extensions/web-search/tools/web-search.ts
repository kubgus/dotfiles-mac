import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { formatResults, searchSearxng } from "../lib/searxng.ts";
import { toHref } from "../lib/urls.ts";

export function registerWebSearch(pi: ExtensionAPI, knownUrls: Set<string>): void {
  pi.registerTool({
    name: "web_search",
    label: "Web Search",
    description:
      "Search the web through a local SearXNG instance. Returns titles, URLs and snippets. Read a result in full with web_fetch.",
    promptSnippet: "Search the web for current information",
    parameters: Type.Object({
      query: Type.String({ description: "The search query" }),
      max_results: Type.Optional(
        Type.Integer({ minimum: 1, maximum: 10, description: "Number of results, default 5" }),
      ),
    }),
    async execute(_toolCallId, params, signal) {
      const { results, unresponsive } = await searchSearxng(params.query, params.max_results ?? 5, signal);
      for (const r of results) {
        const href = toHref(r.url);
        if (href) {
          knownUrls.add(href);
        }
      }
      return { content: [{ type: "text", text: formatResults(params.query, results, unresponsive) }], details: {} };
    },
  });
}
