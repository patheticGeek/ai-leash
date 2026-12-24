import { taskLabel } from "@ai-leash/core/text";
import type { ThreadSummary } from "@ai-leash/core/types";
import {
  SideThreadEmpty,
  SideThreadError,
  SideThreadLine,
  SideThreadLoading,
} from "@ai-leash/ui/thread";
import { useEffect, useState } from "react";
import { getPreferences } from "../../data/preferences";
import { useThreadSummary } from "../../data/threads";
import { host } from "../../lib/hostApi";
import { isPermissionMode, useAppStore, type WorkspaceTab } from "../../store";
import ThreadView from "./ThreadView";

// Before the side thread's `ThreadView` mounts (it reads its agent pick once,
// at mount), hydrate only an explicit saved pick. Otherwise the global side
// thread model default applies in `useThread`. Its permission level is its
// own (Ask when new).
function seedSelection(row: ThreadSummary, main: string) {
  const s = useAppStore.getState();
  const side = row.id;
  if (!s.backendByThread[side]) {
    if (row.backend) {
      s.setThreadBackend(side, {
        backendId: row.backend,
        model: row.model ?? "",
        effort: row.effort,
        agentMode: row.agentMode,
      });
    } else {
      const mainPick = s.backendByThread[main];
      // A side thread default with its own agent beats inheriting the main thread's.
      if (mainPick && !getPreferences().sideThreadDefaultBackend) {
        const p = getPreferences();
        s.setThreadBackend(side, {
          ...mainPick,
          model: p.sideThreadDefaultModel,
          effort: p.sideThreadDefaultEffort || mainPick.effort,
          agentMode: p.sideThreadDefaultAgentMode || null,
        });
      }
    }
  }
  if (
    !s.permissionMode[side] &&
    isPermissionMode(row.permissionMode) &&
    row.permissionMode !== "ask-first"
  ) {
    s.setPermissionMode(side, row.permissionMode);
  }
}

// How the transcript names the main thread: "the project thread", "Task 83", or
// the thread's title.
function mainThreadName(main: ThreadSummary | undefined): string {
  if (main?.role === "project") return "the project thread";
  if (main?.taskNumber != null) return taskLabel(main.taskNumber);
  return main?.title ? `“${main.title}”` : "this thread";
}

// A side thread (`kind: "sidethread"`): a throwaway thread for a quick side
// question, opened from the thread on screen (its "main thread", `tab.threadId`)
// and shown in a tab of its side panel. It's a whole `ThreadView` — composer,
// agent picker, permission prompts — on its own thread
// (`tab.sideThreadId`), in the main thread's checkout. It starts with none of
// the main thread's history; its agent reads it with `read_main_thread` when it
// needs to. Closing the tab deletes it (`panelSlice.closeTab`). See
// `docs/features/threads.md`, "Side threads".
export default function SideThreadTab({ tab }: { tab: WorkspaceTab }) {
  const main = tab.threadId;
  const side = tab.sideThreadId;
  const projectRoot = useAppStore((s) => s.projectRoot);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Every mount (and Try again) re-opens it, so a tab restored after a
  // restart points at the main thread's checkout again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is trigger-only — bumping it re-runs the open for Try again
  useEffect(() => {
    if (!main || !side) return;
    let cancelled = false;
    setError(null);
    host.threadActions
      .openSideThread(main, side)
      .then(() => host.threads.get(side))
      .then((row) => {
        if (cancelled || !row) return;
        seedSelection(row, main);
        setReady(true);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [main, side, attempt]);

  // The tab is just "Side thread"; which thread it's for is said in it.
  const which = mainThreadName(useThreadSummary(main ?? null));

  if (error || !main || !side) {
    return (
      <SideThreadError
        error={error ?? "It has no thread to belong to"}
        onRetry={error ? () => setAttempt((n) => n + 1) : undefined}
      />
    );
  }
  if (!ready) return <SideThreadLoading />;
  // `projectRoot` is null when the main thread has no project.
  return (
    <ThreadView
      threadId={side}
      projectRoot={projectRoot}
      compact
      showCheckout={false}
      sideThread
      leading={<SideThreadLine mainName={which} />}
      emptyState={<SideThreadEmpty mainName={which} />}
    />
  );
}
