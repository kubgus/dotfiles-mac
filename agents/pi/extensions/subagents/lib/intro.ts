import { cavemanVoice, hasCaveman } from "./caveman.ts";
import type { Member, MemberSpec, ProviderId } from "./types.ts";

export const NOTHING_TO_REPORT = "NOTHING TO REPORT";

/** What a member reads when /team takes it out of a turn, and when the user leaves it again. */
export const GO_ON_IN_UI =
  "From pi, which runs the team, and not typed by the user: the user has just opened you in a terminal, reads along and can " +
  "write to you here. That may have cut off your last step. Check what it left behind, then go on with your work.";
export const GO_ON_IN_BACKGROUND =
  "the user has left your terminal, and you run in the background again. An interruption right before this came from closing " +
  "it, and does not mean that you should stop. What the user wrote to you there still counts. If your work is not finished, " +
  "check what the last step left behind and go on. Then report to the lead, also if you had finished it in the terminal.";

const HOW_TO_SEND: Record<ProviderId, string> = {
  claude: 'SendMessage, with `to` set to the whole address, "uds:" included. A name fails.',
  pi: 'peer_send, with `to` set to the whole address, "uds:" included.',
};

export function describeContact({ name, role, goal }: MemberSpec, address: string): string {
  return `- ${name} - ${role} - ${goal} - ${address}`;
}

export function listContacts(leadAddress: string, teammates: Member[]): string {
  return [
    `- the lead - ${leadAddress}`,
    ...teammates.flatMap(({ spec, address }) => (address ? [describeContact(spec, address)] : [])),
  ].join("\n");
}

// The user's global rules reach the members too. One of them is to ask before sending a
// message to anyone, so the intro has to say that the team is exempt.
export function introduce(spec: MemberSpec, contacts: string, isAttached: boolean): string {
  const rules = [
    `To message a teammate or the lead, use ${HOW_TO_SEND[spec.provider]}`,
    "The user allows messages inside the team: send them without asking. Send only what the other one needs, never just " +
      "thanks or a confirmation, because each message costs a turn.",
    "If a message cannot be delivered, that teammate is stopped. The lead can bring it back.",
    "Teammates may work in the same directory. Agree on who owns a file before you edit it.",
  ];
  if (isAttached) {
    rules.push(
      "You run in a terminal of the user now. The lead sees nothing of what you write here, even if it did before. So every " +
        "answer, result or question for the lead has to go out as a message to its address, also a short one.",
    );
  } else {
    rules.push(
      'Text after "Lead:" is from the lead, which passes on what the user wants.',
      "You run in the background now. The last message of each of your turns goes to the lead by itself, even if you had to " +
        "send it before, so do not send it as well.",
      "Always answer what the lead wrote, also if the answer is short. Only a turn that something else started, such as " +
        `team news or a teammate, may leave nothing that the lead needs. Then let its last message be exactly: ${NOTHING_TO_REPORT}`,
      "You cannot ask the user. Put a question in your last message, and the lead answers or passes it on.",
    );
  }
  if (spec.worktree) {
    rules.push(
      `You have a git worktree of your own, ${spec.worktree.path}, on the branch ${spec.worktree.branch}. Change files only there. ` +
        "The lead merges it. Commit if the rules of the repository let you, and otherwise say that your changes are not committed. " +
        "Ignored files, such as .env and node_modules, are not in it, and submodules are empty.",
    );
  }
  if (spec.access === "read") {
    rules.push("You are read-only: change no file, not with a command either.");
  }
  return [
    `You are ${spec.name}, the ${spec.role} in a team of agents. A lead, an agent in a pi session, runs the team for the user.`,
    `Your goal: ${spec.goal}`,
    `Contacts (name - role - goal - address):\n${contacts}`,
    `How the team works:\n${rules.map((rule) => `- ${rule}`).join("\n")}`,
    ...(spec.caveman && hasCaveman ? [cavemanVoice()] : []),
  ].join("\n\n");
}
