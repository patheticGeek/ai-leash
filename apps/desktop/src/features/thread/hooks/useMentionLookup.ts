import {
  type MentionTab,
  mentionNeeds,
  mentionResolver,
  type ResolveMention,
} from "@ai-leash/core/text";
import type { FolderEntry } from "@ai-leash/core/types";
import { useQueries } from "@tanstack/react-query";
import { useActionsOf } from "@/data/actions";
import { useToldBgTerminals } from "@/data/bgTerminals";
import {
  checkoutOfDraft,
  checkoutOfThread,
  type ShownCheckout,
} from "@/data/checkouts";
import { folderQuery } from "@/data/files";
import { useToldTerminals } from "@/data/terminals";
import { useThreadRow, useThreadsByHandle } from "@/data/threads";
import { useDraftCheckout } from "@/lib/useDraftCheckout";
import { tabTitle, useAppStore, type WorkspaceTab } from "@/store";

const NO_TABS: WorkspaceTab[] = [];
const NO_PANELS: Record<string, { panelTabs: WorkspaceTab[] }> = {};
const NO_CENTRES: Record<string, { threadTabs: WorkspaceTab[] }> = {};

const listings = (results: { data?: FolderEntry[] }[]) =>
  results.map((result) => result.data);

const TAB_KINDS = {
  terminal: "terminal",
  action: "output",
  bgterminal: "output",
  browser: "browser",
} as const;

// The terminal and Browser tabs there are, of this thread and the others: what
// they're called is what their strips show.
function useMentionTabs(isNeeded: boolean): MentionTab[] {
  const panel = useAppStore((s) => (isNeeded ? s.panelTabs : NO_TABS));
  const centre = useAppStore((s) => (isNeeded ? s.threadTabs : NO_TABS));
  const panels = useAppStore((s) =>
    isNeeded ? s.panelStateByThread : NO_PANELS,
  );
  const centres = useAppStore((s) =>
    isNeeded ? s.threadTabsByThread : NO_CENTRES,
  );
  // Those on screen first: what's kept of the open thread's can be behind.
  const all = [
    ...panel,
    ...centre,
    ...Object.values(panels).flatMap((p) => p.panelTabs),
    ...Object.values(centres).flatMap((c) => c.threadTabs),
  ];
  return all.flatMap((tab) => {
    const { id, kind } = tab;
    if (!(kind in TAB_KINDS)) return [];
    return {
      id,
      kind: TAB_KINDS[kind as keyof typeof TAB_KINDS],
      title: tabTitle(tab),
      address: tab.url || tab.path,
    };
  });
}

/** What the mention tokens in `text` name now, for the chips of the message box
 * of `threadId` (null: the new thread's): looked up in what the app has of its
 * threads, terminals, tabs and files, so it holds after a restart. */
export function useMentionLookup(
  text: string,
  threadId: string | null,
): ResolveMention {
  const needs = mentionNeeds(text);
  const thread = useThreadRow(threadId);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const { worktreePath } = useDraftCheckout();
  const checkout: ShownCheckout | null = threadId
    ? thread
      ? checkoutOfThread(thread)
      : null
    : checkoutOfDraft({ projectRoot, worktreePath });

  const threads = useThreadsByHandle(needs.threads);
  const shells = useToldTerminals(
    needs.terminals ? (checkout?.ref ?? null) : null,
  );
  // A side thread's are its main thread's.
  const owner = thread?.mainThreadId ?? threadId;
  const background = useToldBgTerminals(needs.terminals ? owner : null);
  const actions = useActionsOf(needs.terminals ? checkout : null);
  const tabs = useMentionTabs(needs.terminals || needs.browsers);
  const listed = useQueries({
    queries: checkout
      ? needs.folders.map((folder) => ({
          ...folderQuery(checkout, folder),
          retry: false,
        }))
      : [],
    combine: listings,
  });

  return mentionResolver({
    thread: (handle) => threads[needs.threads.indexOf(handle)],
    tabs,
    shells,
    // A new thread has none.
    background: owner === null ? [] : background,
    actions: actions.isLoading ? undefined : actions.actions,
    folder: (path) => listed[needs.folders.indexOf(path)],
  });
}
