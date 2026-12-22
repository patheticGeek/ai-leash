import type { AcpCommandInfo } from "@ai-leash/core/types";
import { createContext } from "react";

// The commands of the thread a transcript belongs to, so a sent message that
// ran one shows it highlighted (`ThreadEntry`). Provided by
// `ThreadTranscript` from its `commands`; a transcript without any (a
// sub-agent's) highlights none.
export const ThreadCommandsContext = createContext<readonly AcpCommandInfo[]>(
  [],
);
