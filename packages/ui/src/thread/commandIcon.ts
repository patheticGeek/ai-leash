import { COMPACT_COMMAND, LOCAL_COMMANDS } from "@ai-leash/core/text";
import type { AcpCommandInfo } from "@ai-leash/core/types";
import {
  Bot,
  CircleHelp,
  Eraser,
  type LucideIcon,
  Shrink,
  SquareSlash,
} from "lucide-react";

// The app's own commands' icons; an agent's commands all get the slash.
const LOCAL_ICONS: Record<string, LucideIcon> = {
  clear: Eraser,
  model: Bot,
  help: CircleHelp,
  compact: Shrink,
};

/** Whether `c` is one of the app's own commands rather than the agent's. */
export function isLocalCommand(c: AcpCommandInfo): boolean {
  return LOCAL_COMMANDS.includes(c) || c === COMPACT_COMMAND;
}

/** A command's row icon, here and in the "/help" banner. */
export function commandIcon(c: AcpCommandInfo): LucideIcon {
  return (isLocalCommand(c) && LOCAL_ICONS[c.name]) || SquareSlash;
}
