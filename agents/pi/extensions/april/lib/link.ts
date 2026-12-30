// Makes April one thing in all sessions of pi. The session that holds the socket leads: it has the
// microphone, the fast model and the voice. The others are members and connect to it. The leader is
// a member too, without a socket, so that all else is the same everywhere.
//
// The socket is also the state: April is on while somebody holds it. A session that sees it
// appear joins. If the leader ends, the members race for its place, unless it said "off" first.
//
// Trust boundary: what comes from the leader counts as the words of the user. The folder is only
// for this user, but any process of this user could take the socket. Such a process can already
// change these extensions or type into the terminal, so this opens no new way.
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const LOCK_STALE_MS = 3_000;
const ANSWER_MS = 1_000;
// Longer than the members of a leader that is gone take to find the next one.
const GATHER_MS = 500;
// Not fs.watch, which misses what happens while it starts.
const LOOK_MS = 500;

export interface LinkEvents<Up, Down> {
  /** April is on, and this session has a leader, which can be itself. isAgain: she was on before. */
  onJoin(isLeader: boolean, isAgain: boolean): void;
  onOff(): void;
  /** For a member. */
  onDown(message: Down): void;
  /** For the leader. Undefined when the member has left. */
  onUp(member: string, message: Up | undefined): void;
  onError(message: string): void;
}

type Frame<T> = { off: true } | { hello: string } | { body: T };

function send(socket: Socket, frame: Frame<unknown>): void {
  socket.write(`${JSON.stringify(frame)}\n`);
}

function read<T>(socket: Socket, onFrame: (frame: Frame<T>) => void): void {
  const lines = createInterface({ input: socket });
  // It repeats the errors of the socket, which end in its "close".
  lines.on("error", () => {});
  lines.on("line", (line) => {
    let frame: Frame<T>;
    try {
      frame = JSON.parse(line) as Frame<T>;
    } catch {
      // A session that crashed leaves half a line, and its socket closes next.
      return;
    }
    if (typeof frame === "object" && frame !== null) onFrame(frame);
  });
}

export class Link<Up, Down> {
  private readonly path: string;
  private readonly lock: string;
  private readonly timer: NodeJS.Timeout;
  private readonly id: string;
  private readonly events: LinkEvents<Up, Down>;
  private readonly members = new Map<string, Socket>();
  private server: Server | undefined;
  private leader: Socket | undefined;
  /** One after another: a session that looks for a leader can be asked to lead meanwhile. */
  private joining: Promise<void> = Promise.resolve();
  private isClosed = false;
  /** The leader is gone and the next one is not found yet. For the user, April is on. */
  private isBetween = false;
  /** Said to a leader that may be gone, or while there is none. */
  private wantsOff = false;

  constructor(folder: string, id: string, events: LinkEvents<Up, Down>) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.path = join(folder, "april.sock");
    this.lock = join(folder, "lock");
    this.id = id;
    this.events = events;
    this.timer = setInterval(() => {
      if (!this.hasLeader && existsSync(this.path)) void this.join(false);
    }, LOOK_MS).unref();
    void this.join(false);
  }

  get isOn(): boolean {
    return this.hasLeader || this.isBetween;
  }

  private get hasLeader(): boolean {
    return this.server !== undefined || this.leader !== undefined;
  }

  /** The last session in which she is on. */
  get isAlone(): boolean {
    return this.server !== undefined && this.members.size === 0;
  }

  get isLeader(): boolean {
    return this.server !== undefined;
  }

  turnOn(isAgain = false): Promise<void> {
    this.wantsOff = false;
    return this.join(true, isAgain);
  }

  /** For all sessions. */
  turnOff(): void {
    this.wantsOff = this.isOn && !this.server;
    if (this.leader) {
      send(this.leader, { off: true });
      return;
    }
    if (!this.server) return;
    this.members.forEach((socket) => send(socket, { off: true }));
    this.resign();
    this.events.onOff();
  }

  /** To the leader. */
  up(message: Up): void {
    if (this.server) this.events.onUp(this.id, message);
    else if (this.leader) send(this.leader, { body: message });
  }

  /** From the leader. */
  down(member: string, message: Down): void {
    if (member === this.id) {
      this.events.onDown(message);
      return;
    }
    const socket = this.members.get(member);
    if (socket) send(socket, { body: message });
  }

  /** From the leader to every session, its own too. */
  downToAll(message: Down): void {
    if (!this.server) return;
    this.events.onDown(message);
    this.members.forEach((socket) => send(socket, { body: message }));
  }

  /** This session ends. April goes on in the others. */
  close(): void {
    this.isClosed = true;
    clearInterval(this.timer);
    this.leader?.destroy();
    this.leader = undefined;
    this.resign();
  }

  private resign(): void {
    // First, because it removes the socket, and a member must not find it any more.
    this.server?.close();
    this.server = undefined;
    this.members.forEach((socket) => socket.end());
    this.members.clear();
  }

  private join(mayLead: boolean, isAgain = false): Promise<void> {
    this.joining = this.joining.then(async () => {
      if (this.hasLeader || this.isClosed) return;
      try {
        if (!(await this.follow()) && mayLead && !this.isClosed) await this.lead(isAgain);
      } catch (error) {
        this.events.onError((error as Error).message);
      }
      this.isBetween = false;
      if (!this.wantsOff || !this.hasLeader) return;
      // The others have to be here to hear it, or one of them would lead next.
      if (this.server) await sleep(GATHER_MS);
      this.turnOff();
    }).catch((error: Error) => this.events.onError(error.message));
    return this.joining;
  }

  /** False if nobody leads. */
  private follow(): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = connect(this.path);
      let isOff = false;
      socket.on("error", () => {});
      socket.setTimeout(ANSWER_MS, () => socket.destroy());
      socket.on("connect", () => send(socket, { hello: this.id }));
      read<Down>(socket, (frame) => {
        if ("off" in frame) {
          isOff = true;
        } else if ("body" in frame) {
          this.events.onDown(frame.body);
        } else if (this.isClosed) {
          socket.destroy();
        } else {
          // Not before the leader has answered: it can be on its way out.
          this.leader = socket;
          socket.setTimeout(0);
          this.events.onJoin(false, true);
          resolve(true);
        }
      });
      socket.on("close", () => {
        const wasMember = this.leader === socket;
        resolve(false);
        if (wasMember) this.loseLeader(isOff);
      });
    });
  }

  private loseLeader(isOff: boolean): void {
    this.leader = undefined;
    if (this.isClosed) return;
    if (isOff) {
      this.wantsOff = false;
      this.events.onOff();
      return;
    }
    this.isBetween = true;
    void sleep(randomInt(20, 200)).then(() => this.join(true, true));
  }

  /** Under a lock, because a socket that a crash left behind has to go first, and only once. */
  private async lead(isAgain: boolean): Promise<void> {
    while (!this.takeLock()) await sleep(30);
    try {
      if ((await this.follow()) || this.isClosed) return;
      rmSync(this.path, { force: true });
      const server = createServer((socket) => this.admit(socket));
      await new Promise<void>((resolve, reject) => server.on("error", reject).listen(this.path, resolve));
      this.server = server;
    } finally {
      rmSync(this.lock, { recursive: true, force: true });
    }
    if (this.isClosed) this.resign();
    else this.events.onJoin(true, isAgain);
  }

  private takeLock(): boolean {
    try {
      mkdirSync(this.lock);
      return true;
    } catch {
      const age = Date.now() - (statSync(this.lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) rmSync(this.lock, { recursive: true, force: true });
      return false;
    }
  }

  private admit(socket: Socket): void {
    let member = "";
    socket.on("error", () => {});
    read<Up>(socket, (frame) => {
      if ("hello" in frame) {
        if (!this.server) {
          socket.destroy();
          return;
        }
        member = frame.hello;
        this.members.set(member, socket);
        send(socket, { hello: this.id });
      } else if ("off" in frame) {
        this.turnOff();
      } else if (member) {
        this.events.onUp(member, frame.body);
      }
    });
    socket.on("close", () => {
      if (this.members.get(member) !== socket) return;
      this.members.delete(member);
      this.events.onUp(member, undefined);
    });
  }
}
