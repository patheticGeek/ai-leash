import { PANEL_GROUPS, type PanelId } from "../settings/settingsCatalog";
import type { MobileConnection } from "./computers";

/** The desktop's Settings panels that have something of the computer's. The
 * rest is about how a screen looks, or who may connect. */
export const COMPUTER_PAGES = [
  "agents",
  "thread",
  "editor",
  "files",
] as const satisfies readonly PanelId[];
export type ComputerPage = (typeof COMPUTER_PAGES)[number];

/** Those, under the desktop's group names and in its order. */
export const COMPUTER_PAGE_GROUPS = PANEL_GROUPS.map(({ label, panels }) => ({
  label,
  panels: panels.filter((panel) =>
    COMPUTER_PAGES.some((page) => page === panel.id),
  ),
})).filter((group) => group.panels.length > 0);

/** What each page of a computer's settings is told. */
export interface ComputerPageProps {
  connection: MobileConnection;
  onRetry: () => void;
  onConnect: () => void;
  // Why the phone can't change anything there, and what to do about it.
  cannotWrite?: string;
  // What the computer said to the last change.
  error?: string | null;
  onDismissError: () => void;
  onBack: () => void;
}

export const canChange = ({ connection, cannotWrite }: ComputerPageProps) =>
  connection.phase === "connected" && !cannotWrite;
