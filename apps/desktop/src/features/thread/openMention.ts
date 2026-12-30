// What a click on a mention's chip opens: a thread as anywhere else, a file in
// the side panel, a terminal's or a Browser tab's tab, opened if it has none, a
// task on its project's board.
import {
  browserTabNamed,
  type MentionChip,
  type MentionData,
  type MentionRef,
  type NamedTerminal,
  type TabMentionKind,
  terminalNamed,
} from "@ai-leash/core/text";
import type { UiHost } from "@ai-leash/ui/host";
import { foundTaskQuery } from "../../data/board";
import { projectRootOf } from "../../data/projects";
import { shellTab } from "../../data/terminals";
import { queryClient } from "../../lib/queryClient";
import { useAppStore } from "../../store";
import { showTab } from "../tabs/showTab";
import { showThread } from "./showThread";

/** What there is to look a terminal or a Browser tab up in. */
export type TabMentionData = Pick<
  MentionData,
  "tabs" | "shells" | "background" | "actions"
>;

// A shell's own tab, an Action's output or a background terminal's: the one
// that's open, or a new one in the side panel.
async function openTerminal(terminal: NamedTerminal): Promise<void> {
  const { id, name, source } = terminal;
  const { openPanelTab } = useAppStore.getState();
  // These activate the tab that's there.
  if (source === "action") {
    openPanelTab("action", { path: id, label: name });
  } else if (source === "background") {
    openPanelTab("bgterminal", { path: id, label: name });
  } else if (!(await showTab(id)) && terminal.source === "shell") {
    useAppStore.getState().openTerminalTab(shellTab(terminal.shell));
  }
}

export async function openTabMention(
  kind: TabMentionKind,
  handle: string,
  data: TabMentionData,
): Promise<void> {
  if (kind === "browser") {
    const tab = browserTabNamed(data.tabs, handle);
    if (tab) await showTab(tab.id);
    return;
  }
  const terminal = terminalNamed(data, handle);
  if (terminal) await openTerminal(terminal);
}

export async function openTaskMention(handle: string): Promise<void> {
  const { task, projectId } = await queryClient.fetchQuery(
    foundTaskQuery(handle),
  );
  const root = projectRootOf({ projectId });
  if (task && root) await useAppStore.getState().openTask(root, task.id);
}

/** For a chip in the message box, whose files are `checkoutPath`'s. */
export function openMention(
  ref: MentionRef,
  chip: MentionChip,
  data: TabMentionData,
  checkoutPath: string | undefined,
  openPath: UiHost["openPath"],
): void {
  switch (ref.kind) {
    case "thread":
      if (chip.threadId) void showThread(chip.threadId);
      break;
    case "task":
      openTaskMention(ref.handle).catch(console.error);
      break;
    case "file":
      if (checkoutPath !== undefined) {
        const path = `${checkoutPath}/${ref.path}`;
        openPath(path, ref.startLine, ref.endLine);
      }
      break;
    default:
      void openTabMention(ref.kind, ref.handle, data);
  }
}
