import { SquareTerminal } from "lucide-react";
import type { PhoneRow } from "./PhoneRows";

/** What's open over an output's screen: an Action's ⋯, and its form. */
export const OUTPUT_SHEETS = ["menu", "edit", "access"] as const;
export type OutputSheet = (typeof OUTPUT_SHEETS)[number];

/** The Terminals row of a Tools sheet. */
export interface TerminalsTool {
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

export const terminalsToolRow = ({ cannotOpen }: TerminalsTool): PhoneRow => ({
  id: "terminals",
  label: "Terminals",
  description: cannotOpen,
  icon: SquareTerminal,
  hasChevron: cannotOpen === undefined,
  isDisabled: cannotOpen !== undefined,
});
