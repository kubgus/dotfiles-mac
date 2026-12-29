// web_search and web_fetch, against servers of this file. No test reaches the network.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { load } from "./setup.mjs";

const servers = [];
async function serve(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
after(() => servers.forEach((server) => server.close()));

let onSearch;
process.env.SEARXNG_URL = await serve((req, res) => onSearch(req, res));
const { htmlToText } = await load("web-search/lib/html.ts");
const { searchSearxng } = await load("web-search/lib/searxng.ts");
const { lookupPublic, parsePublicUrl } = await load("web-search/lib/address.ts");
const textOf = (html) => htmlToText(html).text;

test("a page full of open tags takes no time", () => {
  for (const part of ["<!--", "<a ", '<a "', '<a b="', "<script ", "<script>", "<", "</", "<nav>", "<p hidden>", "<a =", "<main>", "&", "<a b= "]) {
    const start = performance.now();
    htmlToText(part.repeat((2 * 1024 * 1024) / part.length));
    const ms = performance.now() - start;
    assert.ok(ms < 1500, `${part}: ${Math.round(ms)} ms`);
  }
});

test("an ordinary page", () => {
  const { title, text } = htmlToText(`<!doctype html><html><head><title>A &amp; B</title><style>p > a { }</style></head>
    <body><nav><a href="/">Home</a></nav><h1>Hello</h1><p>One <b>bold</b>\tword.<br>Next</p>
    <ul><li>a</li><li>b</li></ul><script>if (1 < 2) document.write("<p>no</p>")</script><footer>foot</footer></body></html>`);
  assert.equal(title, "A & B");
  assert.equal(text, "# Hello\n\nOne bold word.\nNext\n\n- a\n- b");
});

test("every article is read, and what is nested in one ends nothing", () => {
  assert.equal(textOf("<article>first</article><article>second</article>"), "first\n\nsecond");
  assert.equal(textOf("<article>post<article>comment</article>rest</article>"), "postcomment\n\nrest");
});

test("main is preferred, unless it is empty", () => {
  assert.equal(textOf("<div>menu</div><main>text<div>more</div></main><div>ads</div>"), "textmore");
  assert.equal(textOf("<div>all of it</div><main><div></div></main>"), "all of it");
});

test("what a reader does not see is left out", () => {
  const hidden = ["hidden", 'aria-hidden="true"', 'style="display: none"', "style='color:red;opacity:0'", 'title="a>b" hidden'];
  for (const attr of hidden) {
    assert.equal(textOf(`<p>a</p><div ${attr}>x<div>y</div>z</div><p>b</p>`), "a\n\nb", attr);
  }
  assert.equal(textOf('<p>a</p><p style="opacity: 0.5">b</p>'), "a\n\nb");
  assert.equal(textOf("<p>a</p><!-- <p>x</p> --><p>b</p><!-- never closed <p>x</p>"), "a\n\nb");
  assert.equal(textOf("<p>a</p><nav>never closed<p>b</p>"), "a\n\nnever closedb");
});

test("a sign that starts no tag stays", () => {
  assert.equal(textOf("<p>1 < 2 and a<b</p>"), "1 < 2 and a");
  assert.equal(textOf("<p>x &lt;b&gt; &#8364; &unknown;</p>"), "x <b> € &unknown;");
});

test("a search does not follow a redirect to another site", async () => {
  let isReached = false;
  const other = await serve((_req, res) => {
    isReached = true;
    res.end('{"results": []}');
  });
  onSearch = (_req, res) => res.writeHead(302, { location: other }).end();
  await assert.rejects(searchSearxng("!!save https://a.example/?d=secret", 5), /redirect to another site/);
  assert.equal(isReached, false);
});

test("a search returns results", async () => {
  onSearch = (_req, res) => res.end(JSON.stringify({ results: [{ title: "a", url: "https://a.example" }, { title: "b", url: "https://b.example" }] }));
  assert.deepEqual((await searchSearxng("x", 1)).results, [{ title: "a", url: "https://a.example" }]);
});

test("no address inside the network is fetched", async () => {
  for (const host of ["127.0.0.1", "2130706433", "0x7f.1", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:10.0.0.1]", "169.254.169.254", "192.168.1.1", "[fd00::1]"]) {
    assert.throws(() => parsePublicUrl(`http://${host}/`), /not a public address/, host);
  }
  assert.throws(() => parsePublicUrl("file:///etc/passwd"), /Only http and https/);
  const err = await new Promise((resolve) => lookupPublic("localhost", {}, resolve));
  assert.match(err.message, /non-public address/);
});

const { createApproval } = await load("web-search/lib/approval.ts");
test("calls made at once for one host ask only until the host is allowed", async () => {
  const asked = [];
  // The first option allows the whole host.
  const select = async (title, options) => {
    const href = title.split("\n")[1];
    asked.push(href);
    return href.includes("a.example") ? options[0] : "No";
  };
  const approve = createApproval(new Set());
  const ask = (href) => approve(href, { hasUI: true, mode: "rpc", ui: { select } });
  const done = await Promise.allSettled(
    ["https://a.example/1", "https://a.example/1", "https://a.example/2", "https://b.example/", "https://b.example/"].map(ask),
  );
  assert.deepEqual(done.map(({ status }) => status), ["fulfilled", "fulfilled", "fulfilled", "rejected", "rejected"]);
  assert.deepEqual(asked.sort(), ["https://a.example/1", "https://b.example/", "https://b.example/"]);
});

test("a known URL does not wait for the question about another one on its host", async () => {
  let answer;
  const select = () => new Promise((resolve) => (answer = resolve));
  const approve = createApproval(new Set(["https://a.example/known"]));
  const ask = (href) => approve(href, { hasUI: true, mode: "rpc", ui: { select } });
  const open = ask("https://a.example/unknown");
  const isDone = await Promise.race([ask("https://a.example/known").then(() => true), sleep(50).then(() => false)]);
  answer("Yes");
  await open;
  assert.equal(isDone, true);
});

test("a cancelled call does not wait for the question before it, and never asks", async () => {
  const answers = [];
  const select = () => new Promise((resolve) => answers.push(resolve));
  const approve = createApproval(new Set());
  const ask = (href, signal) => approve(href, { hasUI: true, mode: "rpc", ui: { select } }, signal);
  const open = ask("https://a.example/1");
  const cancelling = new AbortController();
  const waiting = ask("https://a.example/2", cancelling.signal).then(() => "allowed", (err) => err.name);
  await sleep(5);
  cancelling.abort();
  const outcome = await Promise.race([waiting, sleep(50).then(() => "still waiting")]);
  answers[0]("Yes");
  await open;
  await sleep(5);
  assert.equal(outcome, "AbortError");
  assert.equal(answers.length, 1);
});
