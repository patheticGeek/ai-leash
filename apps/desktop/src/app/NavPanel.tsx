import type {
  ElicitationRequestPayload,
  PermissionRequestPayload,
  UpdateInfo,
} from "@ai-leash/core/types";
import { navLists, splitNavPanelProjects } from "@ai-leash/core/workspace";
import { NavPanel as NavPanelView, type NavProject } from "@ai-leash/ui/nav";
import type { RowAction } from "@ai-leash/ui/primitives";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Clapperboard } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import UsageNavPanelCards from "@/features/usage/UsageNavPanelCards";
import { usePreference, useSetPreferences } from "../data/preferences";
import { useProjectLastOpened } from "../data/projects";
import { useThreads } from "../data/threads";
import { useFinishTask } from "../features/board/useFinishTask";
import { useExportDemoScenario } from "../features/debug/useExportDemoScenario";
import { useMentionThread } from "../features/thread/hooks/useMentionThread";
import { BUILD_LABEL } from "../lib/buildChannel";
import { formatShortcut, kbdKeys, SHORTCUTS } from "../lib/shortcuts";
import { api } from "../lib/tauriApi";
import { type RecentProject, type ThreadSummary, useAppStore } from "../store";
import DeleteThreadDialog from "./DeleteThreadDialog";
import { LiveBoardRow, LiveProjectRow, LiveThreadRow } from "./navRows";
import { pickAndAddProject, startNewThread } from "./projectActions";
import RemoveProjectDialog from "./RemoveProjectDialog";

const NO_THREADS: ThreadSummary[] = [];

const NAV_SHORTCUTS = {
  search: kbdKeys(SHORTCUTS.palette.keys),
  newThread: formatShortcut(SHORTCUTS.newThread.keys),
  collapse: formatShortcut(SHORTCUTS.toggleNavPanel.keys),
};

const basename = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

// The nav panel's container: which projects and threads `NavPanel`
// (`@ai-leash/ui/nav`) lists and in what order, and what its rows' actions
// do. Each row's live data (its timer, branch, hover card) is read by the
// row's own container (`navRows.tsx`).
export default function NavPanel() {
  // The row being switched to is selected from the click on, not once the
  // switch is done (`switchingTo`).
  const activeThreadId = useAppStore((s) => s.switchingTo ?? s.activeThreadId);
  const allThreads = useThreads();
  const recentProjects = useAppStore((s) => s.recentProjects);
  const openThreadById = useAppStore((s) => s.openThread);
  const openProjectBoard = useAppStore((s) => s.openProjectBoard);
  const taskThreads = usePreference("sidebarTaskThreads");
  const layout = usePreference("sidebarLayout");
  const setPreferences = useSetPreferences();
  const deleteThread = useAppStore((s) => s.deleteThread);
  const [pendingDelete, setPendingDelete] = useState<ThreadSummary | null>(
    null,
  );
  const [pendingRemove, setPendingRemove] = useState<RecentProject | null>(
    null,
  );
  const setThreadDone = useAppStore((s) => s.setThreadDone);
  const { finishThread, dialog: finishDialog } = useFinishTask();
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const collapsedProjects = useAppStore((s) => s.navPanelCollapsedProjects);
  const setProjectCollapsed = useAppStore((s) => s.setNavPanelProjectCollapsed);
  const isDoneOpen = useAppStore((s) => s.navPanelDoneOpen);
  const setDoneOpen = useAppStore((s) => s.setNavPanelDoneOpen);
  const addPendingPermission = useAppStore((s) => s.addPendingPermission);
  const resolvePendingPermission = useAppStore(
    (s) => s.resolvePendingPermission,
  );
  const addPendingElicitation = useAppStore((s) => s.addPendingElicitation);
  const resolvePendingElicitation = useAppStore(
    (s) => s.resolvePendingElicitation,
  );
  const projectRoot = useAppStore((s) => s.projectRoot);
  const lastOpened = useProjectLastOpened();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const latest = await api.checkForUpdate().catch(() => null);
      if (!cancelled) setUpdate(latest);
    };
    void check();
    const interval = window.setInterval(() => void check(), 4 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  // One global event carrying its own `threadId` (see
  // `tools::request_permission`), same shape as `thread://generating` — so
  // this only needs one listener each, not one per known thread.
  // Still lives here rather than e.g. `App.tsx` so it's colocated with the
  // other always-mounted, cross-thread state this component already
  // owns.
  useEffect(() => {
    const unlistens = [
      listen<PermissionRequestPayload>("permission://request", (e) => {
        addPendingPermission(e.payload);
      }),
      listen<{ id: string }>("permission://resolved", (e) => {
        resolvePendingPermission(e.payload.id);
      }),
      listen<ElicitationRequestPayload>("elicitation://request", (e) => {
        addPendingElicitation(e.payload);
      }),
      listen<{ id: string }>("elicitation://resolved", (e) => {
        resolvePendingElicitation(e.payload.id);
      }),
    ];
    return () => {
      unlistens.forEach((u) => {
        u.then((f) => f());
      });
    };
  }, [
    addPendingPermission,
    resolvePendingPermission,
    addPendingElicitation,
    resolvePendingElicitation,
  ]);

  // The lists the nav panel shows, worked out once per change to what they're
  // made of rather than on every render (a hover, a menu opening).
  const {
    doneThreads,
    projects,
    openByProject,
    flatThreads,
    looseThreads,
    boardThreads,
    latestByProject,
  } = useMemo(
    () => navLists(allThreads, recentProjects, taskThreads, basename),
    [allThreads, taskThreads, recentProjects],
  );
  // A project's last use: when it was last opened, or for one the database
  // has no row for, its latest thread.
  const recency = (root: string) =>
    lastOpened.get(root) ?? latestByProject.get(root) ?? 0;
  // All but the five most recently opened projects sit behind "More
  // projects".
  const split = splitNavPanelProjects(projects, recency, projectRoot);
  const navProject = (p: RecentProject): NavProject => ({
    path: p.path,
    name: p.name,
    threadId: boardThreads.get(p.path)?.id,
    threads: openByProject.get(p.path) ?? NO_THREADS,
  });

  // Stable row callbacks for the memoized rows; `finishThread` is read
  // through a ref since it isn't stable.
  const finishRef = useRef(finishThread);
  useEffect(() => {
    finishRef.current = finishThread;
  });
  const openThread = useCallback(
    (id: string) => void openThreadById(id),
    [openThreadById],
  );
  const changeDone = useCallback(
    (id: string, isDone: boolean) => {
      if (isDone) void finishRef.current(id);
      else void setThreadDone(id, false);
    },
    [setThreadDone],
  );
  const openBoard = useCallback(
    (path: string) => void openProjectBoard(path),
    [openProjectBoard],
  );
  const projectsRef = useRef(projects);
  useEffect(() => {
    projectsRef.current = projects;
  });
  const askToRemove = useCallback(
    (path: string) =>
      setPendingRemove(
        projectsRef.current.find((p) => p.path === path) ?? null,
      ),
    [],
  );
  const mentionThread = useMentionThread();
  const exportDemo = useExportDemoScenario();
  // Debug mode's "Export as demo scenario" (absent while it's off).
  const moreThreadActions = useMemo(
    () =>
      exportDemo
        ? (thread: ThreadSummary): RowAction[] => [
            {
              id: "export-demo",
              label: "Export as demo scenario…",
              icon: Clapperboard,
              isSeparated: true,
              onSelect: () => exportDemo(thread, { scrub: true }),
            },
            {
              id: "export-demo-unscrubbed",
              label: "Export as demo scenario, unscrubbed…",
              icon: Clapperboard,
              onSelect: () => exportDemo(thread, { scrub: false }),
            },
          ]
        : undefined,
    [exportDemo],
  );

  return (
    <NavPanelView
      activeThreadId={activeThreadId}
      layout={layout}
      onLayoutChange={(sidebarLayout) => setPreferences({ sidebarLayout })}
      taskThreads={taskThreads}
      onTaskThreadsChange={(sidebarTaskThreads) =>
        setPreferences({ sidebarTaskThreads })
      }
      projects={split.visible.map(navProject)}
      moreProjects={split.more.map(navProject)}
      collapsedProjects={collapsedProjects}
      onProjectCollapsedChange={setProjectCollapsed}
      onOpenBoard={openBoard}
      onRemoveProject={askToRemove}
      threads={layout === "flat" ? flatThreads : looseThreads}
      doneThreads={doneThreads}
      isDoneOpen={isDoneOpen}
      onDoneOpenChange={setDoneOpen}
      onOpenThread={openThread}
      onDeleteThread={setPendingDelete}
      onThreadDoneChange={changeDone}
      onMentionThread={mentionThread}
      moreThreadActions={moreThreadActions}
      onSearch={() => setCommandPaletteOpen(true)}
      onNewThread={() => void startNewThread()}
      onAddProject={() => void pickAndAddProject()}
      onOpenSettings={() => setSettingsModalOpen(true)}
      onOpenUpdate={update ? () => void openUrl(update.url) : undefined}
      shortcuts={NAV_SHORTCUTS}
      buildLabel={BUILD_LABEL}
      usage={<UsageNavPanelCards />}
      ThreadRowComponent={LiveThreadRow}
      ProjectRowComponent={LiveProjectRow}
      BoardRowComponent={LiveBoardRow}
    >
      <DeleteThreadDialog
        thread={pendingDelete}
        onCancel={() => setPendingDelete(null)}
        onConfirm={deleteThread}
      />
      <RemoveProjectDialog
        project={pendingRemove}
        onClose={() => setPendingRemove(null)}
      />
      {finishDialog}
    </NavPanelView>
  );
}
