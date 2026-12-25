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
}

export async function openInbox(path: string, onMessage: (message: PeerMessage) => void): Promise<Inbox> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    // The sender is gone or wrote garbage. Neither may take this session down.
    socket.on("error", () => socket.destroy());
    readLines(socket, (line) => {
      try {
        const message = decodeMessage(line);
        if (message) onMessage(message);
      } catch (err) {
        socket.destroy(err as Error);
      }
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
export function post(address: string, line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(address.replace(/^uds:/, ""));
    socket.setTimeout(SEND_TIMEOUT_MS, () => socket.destroy(new Error(`no answer in ${SEND_TIMEOUT_MS} ms`)));
    socket.on("error", (err) => reject(new Error(`Could not deliver to ${address}: ${err.message}`, { cause: err })));
    socket.on("close", () => resolve());
    socket.resume();
    socket.end(line);
  });
}
