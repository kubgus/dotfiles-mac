import type { Member, MemberSpec, ProviderId } from "./types.ts";

export const NOTHING_TO_REPORT = "NOTHING TO REPORT";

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
export function introduce(spec: MemberSpec, contacts: string): string {
  const isStarted = spec.kind === "started";
  const rules = [
    `To message a teammate or the lead, use ${isStarted ? HOW_TO_SEND[spec.provider] : "your tool for messages to other sessions, with the address"}`,
    "The user allows messages inside the team: send them without asking. Send only what the other one needs, never just " +
      "thanks or a confirmation, because each message costs a turn.",
    "If a message cannot be delivered, that teammate is stopped. The lead can bring it back.",
    "Teammates may work in the same directory. Agree on who owns a file before you edit it.",
  ];
  if (isStarted) {
    rules.push(
      'Text after "Lead:" is from the lead, which passes on what the user wants.',
      "The last message of each of your turns goes to the lead by itself, so do not send it as well. If a turn leaves " +
        `nothing that the lead needs, let that message be exactly: ${NOTHING_TO_REPORT}`,
      "You cannot ask the user. Put a question in your last message, and the lead answers or passes it on.",
    );
  } else {
    rules.push("When your part is done, or you have a question, message the lead. It does not see your terminal.");
  }
  if (isStarted && spec.worktree) {
    rules.push(
      `You have a git worktree of your own, ${spec.worktree.path}, on the branch ${spec.worktree.branch}. Change files only there. ` +
        "The lead merges it. Commit if the rules of the repository let you, and otherwise say that your changes are not committed. " +
        "Ignored files, such as .env and node_modules, are not in it.",
    );
  }
  if (isStarted && spec.access === "read") {
    rules.push("You are read-only: change no file, not with a command either.");
  }
  return [
    `You are ${spec.name}, the ${spec.role} in a team of agents. A lead, an agent in a pi session, runs the team for the user.`,
    `Your goal: ${spec.goal}`,
    `Contacts (name - role - goal - address):\n${contacts}`,
    `How the team works:\n${rules.map((rule) => `- ${rule}`).join("\n")}`,
  ].join("\n\n");
}
