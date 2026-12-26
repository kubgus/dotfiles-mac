// Everything that depends on how Claude Code does its cross-session messages. The socket and
// the right of a script to post to it are documented:
// https://code.claude.com/docs/en/cross-session-messaging. The session files, the tag and
// the attributes are not: they were read from version 2.1.358 and tried in both directions
// on 2026-12-26. If messages stop arriving after an update, look here first.
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { isAlive, type Peer } from "./peer.ts";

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

// Undefined for the lines that are not messages, such as the auth line that may come first.
export function decodeMessage(line: string): PeerMessage | undefined {
  const record = JSON.parse(line) as { type?: unknown; message?: { content?: unknown } } | null;
  const content = record?.message?.content;
  if (record?.type !== "user" || typeof content !== "string") return undefined;
  const [, attributes, text] = content.match(TAG) ?? [];
  // A script that posts plain text, or a notice of Claude Code itself.
  if (text === undefined) return { text: content };
  return {
    from: attributes.match(/ from="([^"]+)"/)?.[1],
    fromName: attributes.match(/ from-name="([^"]+)"/)?.[1],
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
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")) as SessionFile)
    .filter((session) => isAlive(session.pid))
    .flatMap(({ pid, sessionId, cwd, name, status, messagingSocketPath }) =>
      messagingSocketPath
        ? [{ id: `claude-${pid}`, name, cwd, status: status ?? "unknown", address: `uds:${messagingSocketPath}`, sessionId }]
        : [],
    );
}
