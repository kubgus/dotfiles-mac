// Teams of coding agents: named interactive Claude Code sessions in Rex tabs, which
// pi starts, watches and relays messages to.
//
// Trust boundary: the orchestrating model writes the task and every relayed message,
// and a page it read can have planted the text. pi asks for no approval, so what a
// member may do is decided by the member's own permission mode. Text is therefore typed
// into a tab only while the member's prompt box is open: in a permission, question or
// folder trust dialog the enter that follows would pick the highlighted "Yes". Control
// characters are removed first, since a terminal reads them as keys, and shift+tab
// changes the permission mode. What a member shows on its screen is untrusted too, so
// every line of it reaches the model behind a "|".
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerTeamsCommand } from "./commands/teams.ts";
import { dropClosedTeams } from "./lib/teams.ts";
import { registerTeamCreate } from "./tools/team-create.ts";
import { registerTeamSend } from "./tools/team-send.ts";
import { registerTeamStatus } from "./tools/team-status.ts";
import { registerTeamStop } from "./tools/team-stop.ts";

export default function (pi: ExtensionAPI) {
  pi.on("session_start", () => dropClosedTeams());

  registerTeamCreate(pi);
  registerTeamStatus(pi);
  registerTeamSend(pi);
  registerTeamStop(pi);
  registerTeamsCommand(pi);
}
