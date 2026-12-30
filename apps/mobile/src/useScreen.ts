import {
  ACTIONS_SHEETS,
  type ActionsSheet,
  BOARD_SHEETS,
  type BoardSheet,
  COMMENT_SHEETS,
  COMPUTER_PAGES,
  type CommentSheet,
  type ComputerPage,
  DIFF_SHEETS,
  type DiffSheet,
  GIT_SHEETS,
  type GitSheet,
  NEW_TASK_SHEETS,
  NEW_THREAD_SHEETS,
  type NewTaskSheet,
  type NewThreadSheet,
  type OnSheetChange,
  OUTPUT_SHEETS,
  type OutputSheet,
  PROJECT_ACTION_SHEETS,
  type ProjectActionSheet,
  SETTINGS_SHEETS,
  type SettingsSheet,
  TASK_SHEETS,
  type TaskSheet,
  TERMINAL_SHEETS,
  type TerminalSheet,
  THREAD_ACTION_SHEETS,
  type ThreadActionSheet,
  type ThreadSheet,
  threadSheetNamed,
} from "@ai-leash/ui/mobile";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

// Which screen is open lives in the page's history, so Android's back button
// and gesture work as they do in any webview.

const SCREENS = [
  "computers",
  "search",
  "filter",
  "limits",
  "connect",
  "takeover",
  "message-lines",
] as const;

/** The settings. */
export interface SettingsScreenRef {
  /** The computer whose settings show, by its id; null for the one Home
   * shows, which this has no say in. */
  settingsOf: string | null;
  sheet: SettingsSheet | null;
  /** The page of that computer's own settings, over the rest. */
  page?: ComputerPage;
  /** The agent its `agents` page is showing. */
  agentId?: string;
}

/** A thread's. `parentId`: the one it belongs to, for a sub-agent's or a side
 * thread, which isn't in the list itself. */
export interface ThreadScreenRef {
  threadId: string;
  parentId: string | null;
  /** What's open over it. */
  sheet: ThreadSheet | null;
}

/** The list, with the menu of one of its threads. */
export interface ThreadMenuRef {
  menuOf: string;
  sheet: ThreadActionSheet;
}

/** The list, with the menu of one of its projects. */
export interface ProjectMenuRef {
  menuOfProject: string;
  sheet: ProjectActionSheet;
}

/** That of a thread that isn't there yet (`newThreadSettings`). */
export interface NewThreadScreenRef {
  newThread: { sheet: NewThreadSheet | null };
}

/** A project's board. */
export interface BoardScreenRef {
  boardOf: string;
  sheet: BoardSheet | null;
  /** The card `sheet` is about. */
  taskId?: string;
}

/** One of its tasks. */
export interface TaskScreenRef {
  taskId: string;
  projectId: string;
  sheet: TaskSheet | null;
}

/** That of a task that isn't there yet (`newTaskDraft`). */
export interface NewTaskScreenRef {
  newTaskIn: string;
  sheet: NewTaskSheet | null;
}

/** A thread's checkout, or a project's main one. */
export type CheckoutOf = { threadId: string } | { projectId: string };

/** A checkout's files. */
export interface FilesScreenRef {
  filesOf: CheckoutOf;
  /** The menu of one of them. */
  isMenuOpen?: boolean;
}

/** One of them. */
export interface FileScreenRef {
  fileOf: CheckoutOf;
  /** Whole, if that's how an agent wrote it. */
  path: string;
  /** What to show of it. */
  lines?: { startLine: number; endLine: number };
  sheet?: CommentSheet | null;
}

/** A checkout's branches, and a project's worktrees. */
export interface GitScreenRef {
  gitOf: CheckoutOf;
  sheet: GitSheet | null;
  /** For the new thread it was opened from, which Back leads to. */
  isPicking?: boolean;
}

/** What changed in a checkout. */
export interface DiffScreenRef {
  diffOf: CheckoutOf;
  /** The file to begin at. */
  path?: string;
  sheet?: DiffSheet | null;
}

/** A checkout's Actions. */
export interface ActionsScreenRef {
  actionsOf: CheckoutOf;
  sheet: ActionsSheet | null;
}

/** A checkout's terminals. */
export interface TerminalsScreenRef {
  terminalsOf: CheckoutOf;
}

/** One of the user's own shells. */
export interface ShellScreenRef {
  shellOf: CheckoutOf;
  terminalId: string;
  sheet: TerminalSheet | null;
}

/** What one of those says: an Action's run, or a background terminal. */
export interface OutputScreenRef {
  outputOf: CheckoutOf;
  actionId?: string;
  terminalId?: string;
  sheet: OutputSheet | null;
}

const named = <S extends string>(sheets: readonly S[], name: string | null) =>
  sheets.find((sheet) => sheet === name) ?? null;

type Screen =
  | (typeof SCREENS)[number]
  | SettingsScreenRef
  | ThreadScreenRef
  | ThreadMenuRef
  | ProjectMenuRef
  | NewThreadScreenRef
  | BoardScreenRef
  | TaskScreenRef
  | NewTaskScreenRef
  | DiffScreenRef
  | FilesScreenRef
  | FileScreenRef
  | GitScreenRef
  | ActionsScreenRef
  | TerminalsScreenRef
  | OutputScreenRef
  | ShellScreenRef
  | null;

const isActionSheet = (sheet: string | null): sheet is ThreadActionSheet =>
  THREAD_ACTION_SHEETS.some((s) => s === sheet);

// Going back to an entry `replaceScreen` made can fire only `popstate`.
const EVENTS = ["hashchange", "popstate"];

function subscribe(listener: () => void) {
  for (const event of EVENTS) window.addEventListener(event, listener);
  return () => {
    for (const event of EVENTS) window.removeEventListener(event, listener);
  };
}

function parse(hash: string): Screen {
  const [name, query] = hash.slice(1).split("?");
  if (name === "settings") {
    const params = new URLSearchParams(query);
    const sheet = named(SETTINGS_SHEETS, params.get("sheet"));
    const page = named(COMPUTER_PAGES, params.get("page"));
    const agentId = params.get("agent");
    return {
      settingsOf: params.get("computer"),
      sheet,
      ...(page ? { page } : {}),
      ...(page === "agents" && agentId ? { agentId } : {}),
    };
  }
  if (name === "thread") {
    const params = new URLSearchParams(query);
    const threadId = params.get("id");
    if (!threadId) return null;
    const parentId = params.get("of");
    return { threadId, parentId, sheet: threadSheetNamed(params.get("sheet")) };
  }
  if (name === "menu") {
    const params = new URLSearchParams(query);
    const menuOf = params.get("id");
    const sheet = params.get("sheet");
    return menuOf && isActionSheet(sheet) ? { menuOf, sheet } : null;
  }
  if (name === "project-menu") {
    const params = new URLSearchParams(query);
    const menuOfProject = params.get("project");
    const sheet = named(PROJECT_ACTION_SHEETS, params.get("sheet"));
    return menuOfProject && sheet ? { menuOfProject, sheet } : null;
  }
  if (name === "new-thread") {
    const asked = new URLSearchParams(query).get("sheet");
    return { newThread: { sheet: named(NEW_THREAD_SHEETS, asked) } };
  }
  if (name === "diff") {
    const params = new URLSearchParams(query);
    const diffOf = parseCheckout(params);
    const path = params.get("path");
    const sheet = named(DIFF_SHEETS, params.get("sheet"));
    return diffOf && { diffOf, sheet, ...(path ? { path } : {}) };
  }
  if (name === "files") {
    const params = new URLSearchParams(query);
    const filesOf = parseCheckout(params);
    return filesOf && { filesOf, isMenuOpen: params.has("menu") };
  }
  if (name === "git") {
    const params = new URLSearchParams(query);
    const gitOf = parseCheckout(params);
    const sheet = named(GIT_SHEETS, params.get("sheet"));
    const isPicking = params.has("pick");
    return gitOf && { gitOf, sheet, ...(isPicking ? { isPicking } : {}) };
  }
  if (name === "actions") {
    const params = new URLSearchParams(query);
    const actionsOf = parseCheckout(params);
    const sheet = named(ACTIONS_SHEETS, params.get("sheet"));
    return actionsOf && { actionsOf, sheet };
  }
  if (name === "terminals") {
    const terminalsOf = parseCheckout(new URLSearchParams(query));
    return terminalsOf && { terminalsOf };
  }
  if (name === "shell") {
    const params = new URLSearchParams(query);
    const shellOf = parseCheckout(params);
    const terminalId = params.get("terminal");
    const sheet = named(TERMINAL_SHEETS, params.get("sheet"));
    return shellOf && terminalId ? { shellOf, terminalId, sheet } : null;
  }
  if (name === "output") {
    const params = new URLSearchParams(query);
    const outputOf = parseCheckout(params);
    const actionId = params.get("action");
    const terminalId = params.get("terminal");
    const sheet = named(OUTPUT_SHEETS, params.get("sheet"));
    const of = actionId ? { actionId } : terminalId ? { terminalId } : null;
    return outputOf && of && { outputOf, ...of, sheet };
  }
  if (name === "file") {
    const params = new URLSearchParams(query);
    const fileOf = parseCheckout(params);
    const path = params.get("path");
    const [startLine, endLine] = (params.get("lines") ?? "")
      .split("-")
      .map(Number);
    if (!fileOf || !path) return null;
    const lines = startLine && endLine ? { startLine, endLine } : null;
    const sheet = named(COMMENT_SHEETS, params.get("sheet"));
    return { fileOf, path, sheet, ...(lines ? { lines } : {}) };
  }
  if (name === "board" || name === "task" || name === "new-task") {
    return parseBoardScreen(name, new URLSearchParams(query));
  }
  return SCREENS.find((screen) => screen === name) ?? null;
}

function parseCheckout(params: URLSearchParams): CheckoutOf | null {
  const threadId = params.get("id");
  const projectId = params.get("project");
  return threadId ? { threadId } : projectId ? { projectId } : null;
}

const writeCheckout = (of: CheckoutOf): Record<string, string> =>
  "threadId" in of ? { id: of.threadId } : { project: of.projectId };

function parseBoardScreen(
  name: "board" | "task" | "new-task",
  params: URLSearchParams,
): Screen {
  const projectId = params.get("project");
  const taskId = params.get("id");
  const asked = params.get("sheet");
  if (!projectId) return null;
  switch (name) {
    case "board": {
      const sheet = named(BOARD_SHEETS, asked);
      return { boardOf: projectId, sheet, ...(taskId ? { taskId } : {}) };
    }
    case "task": {
      const sheet = named(TASK_SHEETS, asked);
      return taskId ? { taskId, projectId, sheet } : null;
    }
    case "new-task":
      return { newTaskIn: projectId, sheet: named(NEW_TASK_SHEETS, asked) };
  }
}

function writeBoardScreen(
  screen: BoardScreenRef | TaskScreenRef | NewTaskScreenRef,
): string {
  const [name, project, id] =
    "boardOf" in screen
      ? ["board", screen.boardOf, screen.taskId]
      : "newTaskIn" in screen
        ? ["new-task", screen.newTaskIn]
        : ["task", screen.projectId, screen.taskId];
  const { sheet } = screen;
  const params = new URLSearchParams({
    project,
    ...(id ? { id } : {}),
    ...(sheet ? { sheet } : {}),
  });
  return `#${name}?${params}`;
}

function write(screen: NonNullable<Screen>): string {
  if (typeof screen === "string") return `#${screen}`;
  if ("settingsOf" in screen) {
    const { settingsOf: computer, sheet, page, agentId } = screen;
    const params = new URLSearchParams({
      ...(computer ? { computer } : {}),
      ...(page ? { page } : {}),
      ...(agentId ? { agent: agentId } : {}),
      ...(sheet ? { sheet } : {}),
    });
    return params.size > 0 ? `#settings?${params}` : "#settings";
  }
  if ("newThread" in screen) {
    const { sheet } = screen.newThread;
    return sheet ? `#new-thread?sheet=${sheet}` : "#new-thread";
  }
  if ("menuOf" in screen) {
    const { menuOf: id, sheet } = screen;
    return `#menu?${new URLSearchParams({ id, sheet })}`;
  }
  if ("menuOfProject" in screen) {
    const { menuOfProject: project, sheet } = screen;
    return `#project-menu?${new URLSearchParams({ project, sheet })}`;
  }
  if ("diffOf" in screen) {
    const { diffOf, path, sheet } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(diffOf),
      ...(path ? { path } : {}),
      ...(sheet ? { sheet } : {}),
    });
    return `#diff?${params}`;
  }
  if ("filesOf" in screen) {
    const { filesOf, isMenuOpen } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(filesOf),
      ...(isMenuOpen ? { menu: "" } : {}),
    });
    return `#files?${params}`;
  }
  if ("gitOf" in screen) {
    const { gitOf, sheet, isPicking } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(gitOf),
      ...(sheet ? { sheet } : {}),
      ...(isPicking ? { pick: "" } : {}),
    });
    return `#git?${params}`;
  }
  if ("fileOf" in screen) {
    const { fileOf, path, lines, sheet } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(fileOf),
      path,
      ...(lines ? { lines: `${lines.startLine}-${lines.endLine}` } : {}),
      ...(sheet ? { sheet } : {}),
    });
    return `#file?${params}`;
  }
  if ("actionsOf" in screen) {
    const { actionsOf, sheet } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(actionsOf),
      ...(sheet ? { sheet } : {}),
    });
    return `#actions?${params}`;
  }
  if ("terminalsOf" in screen) {
    const params = new URLSearchParams(writeCheckout(screen.terminalsOf));
    return `#terminals?${params}`;
  }
  if ("shellOf" in screen) {
    const { shellOf, terminalId, sheet } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(shellOf),
      terminal: terminalId,
      ...(sheet ? { sheet } : {}),
    });
    return `#shell?${params}`;
  }
  if ("outputOf" in screen) {
    const { outputOf, actionId, terminalId, sheet } = screen;
    const params = new URLSearchParams({
      ...writeCheckout(outputOf),
      ...(actionId ? { action: actionId } : {}),
      ...(terminalId ? { terminal: terminalId } : {}),
      ...(sheet ? { sheet } : {}),
    });
    return `#output?${params}`;
  }
  if (!("threadId" in screen)) return writeBoardScreen(screen);
  const params = new URLSearchParams({ id: screen.threadId });
  if (screen.parentId) params.set("of", screen.parentId);
  if (screen.sheet) params.set("sheet", screen.sheet);
  return `#thread?${params}`;
}

export function useScreen(): Screen {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => parse(hash), [hash]);
}

/** Whether something is open over that screen. */
function hasSheet(screen: Screen): boolean {
  if (screen === null) return false;
  if (typeof screen === "string") {
    return ["computers", "search", "filter", "limits"].includes(screen);
  }
  if ("newThread" in screen) return screen.newThread.sheet !== null;
  if ("filesOf" in screen) return screen.isMenuOpen === true;
  if ("terminalsOf" in screen) return false;
  return !!screen.sheet;
}

/** How many steps back it is to the screen that what's open is over: a page of a
 * sheet has the sheet under it. 0 when nothing is. */
export function sheetDepth(): number {
  if (!hasSheet(parse(window.location.hash))) return 0;
  return window.history.state?.sheetDepth ?? 1;
}

export function openScreen(
  screen:
    | SettingsScreenRef
    | "computers"
    | "search"
    | "filter"
    | "message-lines"
    | "limits"
    | ThreadScreenRef
    | ThreadMenuRef
    | ProjectMenuRef
    | NewThreadScreenRef
    | BoardScreenRef
    | TaskScreenRef
    | NewTaskScreenRef
    | DiffScreenRef
    | FilesScreenRef
    | FileScreenRef
    | GitScreenRef
    | ActionsScreenRef
    | TerminalsScreenRef
    | OutputScreenRef
    | ShellScreenRef,
) {
  const depth = hasSheet(screen) ? sheetDepth() + 1 : 0;
  window.location.hash = write(screen);
  if (depth > 0) window.history.replaceState({ sheetDepth: depth }, "");
}

/** From a sheet, which Back then doesn't return to. Another in its place is as
 * deep. */
export function replaceScreen(
  screen:
    | "connect"
    | SettingsScreenRef
    | ThreadScreenRef
    | ThreadMenuRef
    | ProjectMenuRef
    | NewThreadScreenRef
    | BoardScreenRef
    | TaskScreenRef
    | NewTaskScreenRef
    | DiffScreenRef
    | FilesScreenRef
    | FileScreenRef
    | GitScreenRef
    | ActionsScreenRef
    | TerminalsScreenRef
    | OutputScreenRef
    | ShellScreenRef,
) {
  const state = hasSheet(screen) ? window.history.state : null;
  window.history.replaceState(state, "", write(screen));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function goBack() {
  window.history.back();
}

// What's done to a thread takes a while, and the user may be elsewhere by the
// time it is. So these go by what's open then.

/** The thread's own screen, or the list with its menu. */
function screenOf(threadId: string): ThreadScreenRef | ThreadMenuRef | null {
  const screen = parse(window.location.hash);
  if (screen === null || typeof screen !== "object") return null;
  if ("menuOf" in screen) return screen.menuOf === threadId ? screen : null;
  return "threadId" in screen && screen.threadId === threadId ? screen : null;
}

/** The thread's screen, unless it's the one that's open. */
export function openThread(threadId: string) {
  const screen = screenOf(threadId);
  if (screen && "threadId" in screen) return;
  openScreen({ threadId, parentId: null, sheet: null });
}

/** Where a step back was asked for, until the page's history has taken it. */
let isLeaving: string | null = null;
for (const event of EVENTS) {
  window.addEventListener(event, () => {
    isLeaving = null;
  });
}

/** What's open, for `isStillAt`. */
export const whereIsIt = () => window.location.hash;

/** Whether the user is still there, and not on the way back. */
export const isStillAt = (place: string) =>
  window.location.hash === place && isLeaving !== place;

/** Goes back from there, unless they've left it by themselves. */
export function goBackFrom(place: string, steps = 1) {
  if (steps < 1 || !isStillAt(place)) return;
  isLeaving = place;
  window.history.go(-steps);
}

/** Closes the sheet that's open, and has another take the place of the screen
 * under it, which Back then doesn't return to. */
export function replaceUnderSheet(screen: SettingsScreenRef) {
  const place = whereIsIt();
  if (!isStillAt(place)) return;
  const onClosed = () => {
    for (const event of EVENTS) window.removeEventListener(event, onClosed);
    replaceScreen(screen);
  };
  for (const event of EVENTS) window.addEventListener(event, onClosed);
  goBackFrom(place, sheetDepth());
}

/** Closes the thread's menu, or what it led to. `isGone`: leaves its screen
 * too. */
export function closeThreadActions(threadId: string, { isGone = false } = {}) {
  const screen = screenOf(threadId);
  if (!screen) return;
  const isItsOwn = "threadId" in screen;
  const steps =
    (isItsOwn && isGone ? 1 : 0) +
    (isActionSheet(screen.sheet) || isGone ? sheetDepth() : 0);
  goBackFrom(whereIsIt(), steps);
}

/** Has another sheet take the menu's place, if that's still open. The computer's
 * models are listed over the thread itself. */
export function showThreadAction(
  threadId: string,
  sheet: ThreadActionSheet | "models",
) {
  const screen = screenOf(threadId);
  if (!screen || !isActionSheet(screen.sheet)) return;
  if (sheet !== "models") replaceScreen({ ...screen, sheet });
  else if ("threadId" in screen) replaceScreen({ ...screen, sheet });
  else openFromThreadActions(threadId, { threadId, parentId: null, sheet });
}

/** Opens a screen from the thread's menu, if that's still open. Back then goes to
 * the thread. */
export function openFromThreadActions(
  threadId: string,
  next: ThreadScreenRef | TaskScreenRef,
) {
  const screen = screenOf(threadId);
  if (!screen || !isActionSheet(screen.sheet)) return;
  replaceScreen(
    "threadId" in screen
      ? { ...screen, sheet: null }
      : { threadId, parentId: null, sheet: null },
  );
  openScreen(next);
}

/** Changes which sheet is open over a screen: another is a step on, none a step
 * back, or as many as the whole of it is. Keep `open` stable for the result to
 * be. */
export function useSheet<S extends string>(
  sheet: S | null,
  open: (sheet: S) => void,
): OnSheetChange<S> {
  // The page's history takes a moment: closing a sheet again meanwhile would
  // leave the screen.
  const isClosing = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it has closed once `sheet` is another
  useEffect(() => {
    isClosing.current = false;
  }, [sheet]);
  return useCallback(
    (next, isAll) => {
      if (next) return open(next);
      if (!sheet || isClosing.current) return;
      isClosing.current = true;
      window.history.go(isAll ? -sheetDepth() : -1);
    },
    [sheet, open],
  );
}
