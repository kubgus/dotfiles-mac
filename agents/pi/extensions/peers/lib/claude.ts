// Everything that depends on how Claude Code does its cross-session messages. The socket and
// the right of a script to post to it are documented:
// https://code.claude.com/docs/en/cross-session-messaging. The session files, the tag and
// the attributes are not: they were read from version 2.1.358 and tried in both directions
// on 2026-12-26. If messages stop arriving after an update, look here first.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { MAX_NAME_CHARS } from "../config.ts";
import { isAlive, type Peer, readSessionFile } from "./peer.ts";
import { cleanText, toLine } from "./text.ts";

export interface PeerMessage {
  /** Where an answer goes, as "uds:/path". */
  from?: string;
  fromName?: string;
  text: string;
}

const TAG = /^<cross-session-message([^>]*)>\n([\s\S]*)\n<\/cross-session-message>$/;

// No from-mode: "bypass" makes Claude Code hold the message, and "prompting" is not true of pi.
export function encodeMessage({ from, fromName, text }: Required<PeerMessage>): string {
  const name = fromName.replace(/["<>\r\n]/g, " ");
  const content = `<cross-session-message from="${from}" from-name="${name}">\n${text}\n</cross-session-message>`;
  return `${JSON.stringify({ type: "user", message: { role: "user", content }, from })}\n`;
}

function toText(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  return (content as { text?: unknown }[]).flatMap(({ text }) => (typeof text === "string" ? [text] : [])).join("\n");
}

// Undefined for the lines that are not messages, such as the auth line that may come first.
export function decodeMessage(line: string): PeerMessage | undefined {
  const record = JSON.parse(line) as { type?: unknown; message?: { content?: unknown } } | null;
  const content = toText(record?.message?.content);
  if (record?.type !== "user" || !content) return undefined;
  const [, attributes, text] = content.match(TAG) ?? [];
  // A script that posts plain text, or a notice of Claude Code itself.
  if (text === undefined) return { text: content };
  // Both end up in a sentence of ours, so neither may bring a line of its own.
  const from = attributes.match(/ from="(uds:[^"\s]+)"/)?.[1];
  const fromName = attributes.match(/ from-name="([^"]+)"/)?.[1];
  return {
    from: from && cleanText(from) === from ? from : undefined,
    fromName: fromName && toLine(fromName).slice(0, MAX_NAME_CHARS),
    text,
  };
}

interface SessionFile {
  pid: number;
  sessionId: string;
  cwd: string;
  name?: string;
  status?: string;
  messagingSocketPath?: string;
}

// Only the .json files: the .key files beside them are credentials.
export function listClaudeSessions(): Peer[] {
  const dir = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "sessions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => readSessionFile<SessionFile>(join(dir, file)) ?? [])
    .filter((session) => isAlive(session.pid))
    .flatMap(({ pid, sessionId, cwd, name, status, messagingSocketPath }) =>
      messagingSocketPath
        ? [{ id: `claude-${pid}`, name, cwd, status: status ?? "unknown", address: `uds:${messagingSocketPath}`, sessionId }]
        : [],
    );
}
