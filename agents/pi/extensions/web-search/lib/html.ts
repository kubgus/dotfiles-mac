const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? match;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

// Attribute values may contain ">", so a tag ends only at a ">" outside quotes.
const ATTRS = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`;

function openTag(name: string): RegExp {
  return new RegExp(`<(?:${name})\\b${ATTRS}>`, "gi");
}

const TAG = new RegExp(`<(/?)([a-z][\\w-]*)\\b${ATTRS}>`, "gi");
const ATTR = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const HIDDEN_STYLE =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|(?:opacity|font-size)\s*:\s*0(?![.\d]*[1-9]))/i;

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);

function parseAttrs(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const body = tag.replace(/^<[a-z][\w-]*/i, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(ATTR)) {
    attrs.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function isHiddenTag(tag: string): boolean {
  const attrs = parseAttrs(tag);
  return (
    attrs.has("hidden") ||
    attrs.get("aria-hidden")?.toLowerCase() === "true" ||
    HIDDEN_STYLE.test(attrs.get("style") ?? "")
  );
}

// Injected instructions usually hide in elements a reader never sees. Depth is counted so a nested close tag
// cannot end a hidden element early; an unclosed hidden element runs to the end of the page.
function removeHidden(html: string): string {
  let out = "";
  let kept = 0;
  let hidden: { name: string; depth: number } | undefined;
  for (const m of html.matchAll(TAG)) {
    const [tag, slash, rawName] = m;
    const name = rawName.toLowerCase();
    if (hidden) {
      if (name === hidden.name) {
        hidden.depth += slash ? -1 : 1;
      }
      if (hidden.depth === 0) {
        hidden = undefined;
        kept = m.index + tag.length;
      }
      continue;
    }
    if (slash || VOID_TAGS.has(name) || !isHiddenTag(tag)) {
      continue;
    }
    out += html.slice(kept, m.index);
    hidden = { name, depth: 1 };
  }
  return hidden ? out : out + html.slice(kept);
}

export function htmlToText(html: string): { title: string; text: string } {
  const title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
  const visible = removeHidden(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style|noscript|svg|template|head|nav|footer)\b[\s\S]*?<\/\1>/gi, ""),
  );
  const main = visible.match(new RegExp(`<(article|main)\\b${ATTRS}>([\\s\\S]*?)</\\1>`, "i"))?.[2] ?? visible;
  const text = main
    .replace(openTag("h[1-6]"), "\n\n# ")
    .replace(openTag("li"), "\n- ")
    .replace(openTag("br|hr"), "\n")
    .replace(/<\/(p|div|section|article|header|blockquote|pre|tr|table|ul|ol|h[1-6])>/gi, "\n\n")
    .replace(new RegExp(`</?[a-z!]${ATTRS}>`, "gi"), "")
    .replace(/[ \t\f\v\r]+/g, " ");
  const lines = decodeEntities(text).split("\n").map((line) => line.trim());
  return { title, text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() };
}
