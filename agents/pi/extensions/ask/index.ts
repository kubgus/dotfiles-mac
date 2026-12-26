import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { registerAsk } from "./tools/ask.ts";

export default function (pi: ExtensionAPI) {
  registerAsk(pi);
}
