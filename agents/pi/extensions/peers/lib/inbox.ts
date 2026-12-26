import { chmodSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";

import { MAX_LINE_CHARS, SEND_TIMEOUT_MS } from "../config.ts";
import { decodeMessage, type PeerMessage } from "./claude.ts";

export interface Inbox {
  close(): Promise<void>;
}

function readLines(socket: Socket, onLine: (line: string) => void): void {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop() ?? "";
    lines.filter(Boolean).forEach(onLine);
    if (buffer.length > MAX_LINE_CHARS) socket.destroy();
  });
  // A sender may leave out the last newline.
  socket.on("end", () => {
    if (buffer) onLine(buffer);
  });
}

// One line that is no message must not cost the ones around it.
function tryDecode(line: string): PeerMessage | undefined {
  try {
    return decodeMessage(line);
  } catch {
    return undefined;
  }
}

export async function openInbox(path: string, onMessage: (message: PeerMessage) => void): Promise<Inbox> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    // The sender is gone. That must not take this session down.
    socket.on("error", () => socket.destroy());
    readLines(socket, (line) => {
      const message = tryDecode(line);
      if (message) onMessage(message);
    });
  });
  // Left by a killed process that had the same pid.
  rmSync(path, { force: true });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  chmodSync(path, 0o600);
  return {
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        sockets.forEach((socket) => socket.destroy());
      }),
  };
}

// Resolves when the other session has taken the line, not when its model has read it.
export async function post(address: string, line: string): Promise<void> {
  if (line.length > MAX_LINE_CHARS) {
    throw new Error(`The message is too long: ${line.length} characters of at most ${MAX_LINE_CHARS}. Write it to a file and send the path`);
  }
  await new Promise<void>((resolve, reject) => {
    const socket = connect(address.replace(/^uds:/, ""));
    socket.setTimeout(SEND_TIMEOUT_MS, () => socket.destroy(new Error(`no answer in ${SEND_TIMEOUT_MS} ms`)));
    socket.on("error", (err) => reject(new Error(`Could not deliver to ${address}: ${err.message}`, { cause: err })));
    socket.on("close", () => resolve());
    socket.resume();
    socket.end(line);
  });
}
