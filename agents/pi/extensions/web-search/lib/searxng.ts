import { SEARCH_TIMEOUT_MS, SEARXNG_URL } from "../config.ts";
import { fenceUntrusted } from "./fence.ts";
import { withTimeout } from "./timeout.ts";

export interface SearxngResult {
  title: string;
  url: string;
  content?: string;
}

interface SearxngResponse {
  results: SearxngResult[];
  unresponsive_engines?: [string, string][];
}

export async function searchSearxng(query: string, maxResults: number, signal?: AbortSignal) {
  const url = new URL("/search", SEARXNG_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");

  let res: Response;
  try {
    // A query with a bang such as "!!g" is answered with a redirect to another site. To follow it
    // would send the query there, to any address and without asking the user.
    res = await fetch(url, { redirect: "manual", signal: withTimeout(signal, SEARCH_TIMEOUT_MS) });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error(
      `SearXNG is not reachable at ${SEARXNG_URL}. Start the container from agents/pi/searxng/compose.yaml in the dotfiles repo.`,
      { cause: err },
    );
  }
  if (res.status === 403) {
    throw new Error("SearXNG refused JSON output. Add json to search.formats in agents/pi/searxng/compose.yaml.");
  }
  if (res.status >= 300 && res.status < 400) {
    throw new Error('SearXNG answered with a redirect to another site. Search without a "!!" bang in the query.');
  }
  if (!res.ok) throw new Error(`SearXNG answered ${res.status} ${res.statusText} for ${url}`);

  const data = (await res.json()) as SearxngResponse;
  return { results: data.results.slice(0, maxResults), unresponsive: data.unresponsive_engines ?? [] };
}

export function formatResults(query: string, results: SearxngResult[], unresponsive: [string, string][]): string {
  if (results.length === 0) {
    const engines = unresponsive.map(([name, reason]) => `${name} (${reason})`).join(", ");
    return `No results for "${query}".${engines ? ` Unresponsive engines: ${engines}.` : ""}`;
  }
  return fenceUntrusted(
    results
      .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.content ? `\n   ${r.content.trim()}` : ""}`)
      .join("\n\n"),
  );
}
