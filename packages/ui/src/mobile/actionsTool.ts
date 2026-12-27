import { Zap } from "lucide-react";
import type { PhoneRow } from "./PhoneRows";

/** What's open over the Actions screen: the menu of one of them, and the form
 * that adds or changes one. */
export const ACTIONS_SHEETS = ["menu", "add", "edit", "access"] as const;
export type ActionsSheet = (typeof ACTIONS_SHEETS)[number];

/** The Actions row of a Tools sheet. */
export interface ActionsTool {
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

export const actionsToolRow = ({ cannotOpen }: ActionsTool): PhoneRow => ({
  id: "actions",
  label: "Actions",
  description: cannotOpen,
  icon: Zap,
  hasChevron: cannotOpen === undefined,
  isDisabled: cannotOpen !== undefined,
});
