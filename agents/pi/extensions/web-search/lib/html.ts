// The readable text of a page. The page is untrusted, and this runs on pi's only thread, so
// it goes over the page once: a pattern that looks for the end of a tag again from every "<"
// took seconds on a small page full of open ones, and nothing could stop it.
//
// Injected instructions usually hide in elements a reader never sees, so those are left out.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? match;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

const HIDDEN_STYLE =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|(?:opacity|font-size)\s*:\s*0(?![.\d]*[1-9]))/i;

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);
// No tag counts inside these but their own end.
const RAW_TAGS = new Set(["script", "style", "noscript", "title", "textarea"]);
const SKIPPED_TAGS = new Set(["svg", "template", "nav", "footer"]);
const BLOCK_TAGS = new Set([
  "p", "div", "section", "article", "header", "blockquote", "pre", "tr", "table", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6",
]);
const OPENING_TEXT: Record<string, string> = {
  h1: "\n\n# ", h2: "\n\n# ", h3: "\n\n# ", h4: "\n\n# ", h5: "\n\n# ", h6: "\n\n# ", li: "\n- ", br: "\n", hr: "\n",
};

interface Tag {
  name: string;
  isClosing: boolean;
  attrs: Map<string, string>;
  end: number;
}

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

/** The value of an attribute from index on, and where it ends. Undefined if the page ends first. */
function readValue(html: string, index: number): { value: string; end: number } | undefined {
  const quote = html[index];
  if (quote !== '"' && quote !== "'") {
    const value = matchAt(/[^\s>]*/y, html, index)?.[0] ?? "";
    return { value, end: index + value.length };
  }
  const end = html.indexOf(quote, index + 1);
  return end < 0 ? undefined : { value: html.slice(index + 1, end), end: end + 1 };
}

/** The tag whose name starts at index. Undefined if the page ends first. */
function readTag(html: string, index: number, isClosing: boolean): Tag | undefined {
  const name = matchAt(/[^\s/>]+/y, html, index)?.[0] ?? "";
  const attrs = new Map<string, string>();
  let at = index + name.length;
  while (at < html.length) {
    at += matchAt(/[\s/]*/y, html, at)?.[0].length ?? 0;
    if (html[at] === ">") return { name: name.toLowerCase(), isClosing, attrs, end: at + 1 };
    const key = matchAt(/=?[^\s/>=]*/y, html, at)?.[0] ?? "";
    at += key.length;
    const equals = matchAt(/\s*=\s*/y, html, at)?.[0];
    const value = equals ? readValue(html, at + equals.length) : { value: "", end: at };
    if (!value) return undefined;
    attrs.set(key.toLowerCase(), value.value);
    at = value.end;
  }
  return undefined;
}

function isHidden({ attrs }: Tag): boolean {
  return (
    attrs.has("hidden") ||
    attrs.get("aria-hidden")?.toLowerCase() === "true" ||
    HIDDEN_STYLE.test(attrs.get("style") ?? "")
  );
}

/** An element that is open. Its own name is counted, so that a nested end tag does not end it early. */
interface OpenElement {
  name: string;
  depth: number;
  /** How much text was there before it. */
  start: number;
}

function isEndOf(element: OpenElement, { name, isClosing }: Tag): boolean {
  if (name === element.name) element.depth += isClosing ? -1 : 1;
  return element.depth === 0;
}

class TextCollector {
  title = "";
  private readonly parts: string[] = [];
  /** An unclosed one runs to the end of the page. */
  private hidden: OpenElement | undefined;
  /** Its text goes only once it is closed: an unclosed nav must not cost the page. */
  private skipped: OpenElement | undefined;
  private main: (OpenElement & { end?: number }) | undefined;

  addText(text: string): void {
    if (!this.hidden) this.parts.push(text);
  }

  addRaw({ name }: Tag, content: string): void {
    if (this.hidden || this.skipped) return;
    if (name === "title") this.title ||= decodeEntities(content).trim();
    if (name === "textarea") this.parts.push(content);
  }

  addTag(tag: Tag): void {
    if (this.hidden) {
      if (isEndOf(this.hidden, tag)) this.hidden = undefined;
      return;
    }
    const { name, isClosing } = tag;
    const element = { name, depth: 1, start: this.parts.length };
    if (!isClosing && !VOID_TAGS.has(name) && isHidden(tag)) {
      this.hidden = element;
      return;
    }
    if (this.skipped) {
      if (isEndOf(this.skipped, tag)) {
        this.parts.length = this.skipped.start;
        this.skipped = undefined;
      }
      return;
    }
    if (!isClosing && SKIPPED_TAGS.has(name)) {
      this.skipped = element;
      return;
    }
    if (this.main && this.main.end === undefined) {
      if (isEndOf(this.main, tag)) this.main.end = this.parts.length;
    } else if (name === "main" && !isClosing && !this.main) {
      this.main = element;
    }
    if (isClosing && BLOCK_TAGS.has(name)) this.parts.push("\n\n");
    if (!isClosing && OPENING_TEXT[name]) this.parts.push(OPENING_TEXT[name]);
  }

  /** The main element if it has text, otherwise the whole page. */
  getText(): string {
    return (this.main && tidy(this.parts.slice(this.main.start, this.main.end))) || tidy(this.parts);
  }
}

function tidy(parts: string[]): string {
  const lines = decodeEntities(parts.join("").replace(/[ \t\f\v\r]+/g, " ")).split("\n");
  return lines.map((line) => line.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Where to go on after "<!" or "<?". */
function skipComment(html: string, index: number): number {
  const isComment = html.startsWith("<!--", index);
  const end = html.indexOf(isComment ? "-->" : ">", index + 2);
  return end < 0 ? html.length : end + (isComment ? 3 : 1);
}

/** Collects the tag and, if it is raw, all of its content. Returns where to go on. */
function collectTag(html: string, index: number, isClosing: boolean, collector: TextCollector): number {
  const tag = readTag(html, index, isClosing);
  // A browser drops a tag that the page ends in, too.
  if (!tag) return html.length;
  if (isClosing || !RAW_TAGS.has(tag.name)) {
    collector.addTag(tag);
    return tag.end;
  }
  const close = matchAt(new RegExp(`</${tag.name}(?=[\\s/>])`, "gi"), html, tag.end);
  collector.addRaw(tag, html.slice(tag.end, close?.index));
  return close ? (readTag(html, close.index + 2, true)?.end ?? html.length) : html.length;
}

export function htmlToText(html: string): { title: string; text: string } {
  const collector = new TextCollector();
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    collector.addText(html.slice(at, open < 0 ? undefined : open));
    if (open < 0) break;
    const [, slash, start] = matchAt(/<(\/?)([a-z!?]?)/iy, html, open) ?? [];
    if (start === "!" || start === "?") {
      at = skipComment(html, open);
    } else if (start) {
      at = collectTag(html, open + 1 + slash.length, slash === "/", collector);
    } else {
      collector.addText("<");
      at = open + 1;
    }
  }
  return { title: collector.title, text: collector.getText() };
}
