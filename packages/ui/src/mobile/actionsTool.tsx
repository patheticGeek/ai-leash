import type { Action } from "@ai-leash/core/types";
import { runningActions } from "@ai-leash/core/workspace";
import { Text } from "@astryxdesign/core/Text";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Zap } from "lucide-react";
import type { PhoneRow } from "./PhoneRows";

// As the label of the desktop's top-bar button while its Action runs.
const styles = stylex.create({
  running: { color: colorVars["--color-text-warning"] },
});

/** What's open over the Actions screen: the menu of one of them, and the form
 * that adds or changes one. */
export const ACTIONS_SHEETS = ["menu", "add", "edit", "access"] as const;
export type ActionsSheet = (typeof ACTIONS_SHEETS)[number];

/** The Actions row of a Tools sheet, and what its button says of them. */
export interface ActionsTool {
  // The checkout's. Undefined until they're known.
  actions?: readonly Action[];
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

/** What the Tools button is called, and whether it's amber: it is while any
 * Action runs, as the arrow of the desktop's top-bar button is. */
export function toolsButton(actionsTool: ActionsTool | null | undefined) {
  const running = runningActions(actionsTool?.actions ?? []);
  const names = running.map((a) => a.name).join(", ");
  return running.length > 0
    ? { label: `Tools: ${names} running`, color: "warning" as const }
    : { label: "Tools", color: "inherit" as const };
}

export function actionsToolRow({
  actions = [],
  cannotOpen,
}: ActionsTool): PhoneRow {
  const running = runningActions(actions);
  return {
    id: "actions",
    label: "Actions",
    description: cannotOpen,
    icon: Zap,
    ...(running.length > 0 && {
      iconColor: "warning",
      endContent: (
        <Text type="supporting" maxLines={1} xstyle={styles.running}>
          {running[0].name}
        </Text>
      ),
    }),
    hasChevron: cannotOpen === undefined,
    isDisabled: cannotOpen !== undefined,
  };
}
