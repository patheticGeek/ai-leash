import type { AcpCommandInfo } from "@ai-leash/core/types";
import { createContext } from "react";

// The commands of the thread a transcript belongs to, so a sent message that
// ran one shows it highlighted (`ThreadEntryRenderer`). Provided by
// `ThreadView`; a transcript without one (a sub-agent's) highlights none.
export const SlashCommandsContext = createContext<readonly AcpCommandInfo[]>(
  [],
);
