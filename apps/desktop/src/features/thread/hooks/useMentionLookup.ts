import {
  type MentionChip,
  type MentionRef,
  type MentionTab,
  mentionNeeds,
  mentionResolver,
  type ResolveMention,
} from "@ai-leash/core/text";
import type { FolderEntry, FoundTask } from "@ai-leash/core/types";
import { useUiHost } from "@ai-leash/ui/host";
import { useQueries } from "@tanstack/react-query";
import { useActionsOf } from "@/data/actions";
import { useToldBgTerminals } from "@/data/bgTerminals";
import { foundTaskQuery } from "@/data/board";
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
import { openMention } from "../openMention";

const NO_TABS: WorkspaceTab[] = [];
const NO_PANELS: Record<string, { panelTabs: WorkspaceTab[] }> = {};
const NO_CENTRES: Record<string, { threadTabs: WorkspaceTab[] }> = {};

const listings = (results: { data?: FolderEntry[] }[]) =>
  results.map((result) => result.data);

// Null: it was deleted. Undefined: the host hasn't said.
const foundTasks = (results: { data?: FoundTask }[]) =>
  results.map(({ data }) => data && (data.task ?? null));

const TAB_KINDS = {
  terminal: "terminal",
  action: "output",
  bgterminal: "output",
  browser: "browser",
} as const;

function mentionTabs(tabs: WorkspaceTab[]): MentionTab[] {
  return tabs.flatMap((tab) => {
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

// The terminal and Browser tabs there are: those on screen (this thread's two
// strips), and all of them, the other threads' too. What they're called is what
// their strips show.
function useMentionTabs(isNeeded: boolean) {
  const panel = useAppStore((s) => (isNeeded ? s.panelTabs : NO_TABS));
  const centre = useAppStore((s) => (isNeeded ? s.threadTabs : NO_TABS));
  const panels = useAppStore((s) =>
    isNeeded ? s.panelStateByThread : NO_PANELS,
  );
  const centres = useAppStore((s) =>
    isNeeded ? s.threadTabsByThread : NO_CENTRES,
  );
  const onScreen = [...panel, ...centre];
  return {
    onScreen: mentionTabs(onScreen),
    // Those on screen first: what's kept of the open thread's can be behind.
    all: mentionTabs([
      ...onScreen,
      ...Object.values(panels).flatMap((p) => p.panelTabs),
      ...Object.values(centres).flatMap((c) => c.threadTabs),
    ]),
  };
}

/** The terminals and tabs there are for the message box of `threadId` (null: the
 * new thread's), for its chips and its `@` menu; each is read only while it's
 * needed. */
export function useMentionSources(
  threadId: string | null,
  needs: { terminals: boolean; browsers: boolean },
) {
  const thread = useThreadRow(threadId);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const { worktreePath } = useDraftCheckout();
  const checkout: ShownCheckout | null = threadId
    ? thread
      ? checkoutOfThread(thread)
      : null
    : checkoutOfDraft({ projectRoot, worktreePath });

  const shells = useToldTerminals(
    needs.terminals ? (checkout?.ref ?? null) : null,
  );
  // A side thread's are its main thread's.
  const owner = thread?.mainThreadId ?? threadId;
  const background = useToldBgTerminals(needs.terminals ? owner : null);
  const actions = useActionsOf(needs.terminals ? checkout : null);
  const tabs = useMentionTabs(needs.terminals || needs.browsers);

  return {
    checkout,
    tabs,
    shells,
    // A new thread has none.
    background: owner === null ? [] : background,
    actions: actions.isLoading ? undefined : actions.actions,
  };
}

/** What the mention tokens in `text` name now, for the chips of the message box
 * of `threadId` (null: the new thread's): looked up in what the app has of its
 * threads, tasks, terminals, tabs and files, so it holds after a restart. And what a
 * click on one of those chips opens. */
export function useMentionLookup(
  text: string,
  threadId: string | null,
): {
  resolveMention: ResolveMention;
  openMention: (ref: MentionRef, chip: MentionChip) => void;
} {
  const needs = mentionNeeds(text);
  const threads = useThreadsByHandle(needs.threads);
  const tasks = useQueries({
    queries: needs.tasks.map(foundTaskQuery),
    combine: foundTasks,
  });
  const { checkout, tabs, shells, background, actions } = useMentionSources(
    threadId,
    needs,
  );
  const listed = useQueries({
    queries: checkout
      ? needs.folders.map((folder) => ({
          ...folderQuery(checkout, folder),
          retry: false,
        }))
      : [],
    combine: listings,
  });

  const { openPath } = useUiHost();
  const data = { tabs: tabs.all, shells, background, actions };
  return {
    resolveMention: mentionResolver({
      ...data,
      thread: (handle) => threads[needs.threads.indexOf(handle)],
      task: (handle) => tasks[needs.tasks.indexOf(handle)],
      folder: (path) => listed[needs.folders.indexOf(path)],
    }),
    openMention: (ref, chip) =>
      openMention(ref, chip, data, checkout?.path, openPath),
  };
}
