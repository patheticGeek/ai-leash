// A mention token as it's written, and what a chip says of it: the message box
// draws one in its place, and a just-sent message lists them as the stored one
// will. What a token names is looked up by the app, from what it has now, so
// none of this is remembered from the drop or pick that wrote it.

import type {
  Action,
  BackgroundTerminal,
  BoardTask,
  FolderEntry,
  TabMention,
  TerminalEntry,
} from "../types/generated/host.ts";
import {
  looksLikeHandle,
  TRAILING_PUNCTUATION,
  threadMentionHandle,
} from "./mentions.ts";
import { taskTitle } from "./taskLabel.ts";

/** What a token says it names. */
export type MentionRef =
  | { kind: "thread" | "task" | "terminal" | "browser"; handle: string }
  | { kind: "file"; path: string; startLine?: number; endLine?: number };

/** One token in a text: `start`/`end` are its span, without the punctuation
 * after it. */
export interface MentionToken {
  start: number;
  end: number;
  ref: MentionRef;
}

export interface MentionChip {
  kind: "file" | "folder" | "thread" | "task" | "terminal" | "browser";
  /** What the chip shows. */
  label: string;
  /** What it is and its full name, on hover. */
  detail: string;
  /** `gone`: what it named is closed or deleted. `unknown`: the app can't say
   * what it names (yet, or ever: a phone has none of the computer's Browser
   * tabs). Left out: it's there. */
  state?: "gone" | "unknown";
  /** A thread's full id. */
  threadId?: string;
}

/** The chip of a token, or null for one that stays text: a path that names no
 * file. */
export type ResolveMention = (ref: MentionRef) => MentionChip | null;

// `terminal:`, `browser:` or `task:` and a handle, as `tab_mentions::tokens_of`
// in Rust.
const TAB_TOKEN = /^(terminal|browser|task):([A-Za-z0-9_-]+)$/;
// Never a path, whatever follows.
const KINDS = /^(terminal|browser|task|thread|chat):/;
const LINES = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/;

function lines(start: string | undefined, end: string | undefined) {
  if (start === undefined) return {};
  const startLine = Number(start);
  return { startLine, endLine: end === undefined ? startLine : Number(end) };
}

// `raw`: the word with the punctuation after it, which may be a kind's colon.
function refOf(word: string, raw: string): MentionRef | null {
  const tab = TAB_TOKEN.exec(word);
  if (tab) {
    const kind = tab[1] as "terminal" | "browser" | "task";
    return { kind, handle: tab[2] };
  }
  const handle = threadMentionHandle(word);
  if (handle !== null) {
    return looksLikeHandle(handle) ? { kind: "thread", handle } : null;
  }
  if (KINDS.test(raw)) return null;
  const [, path = "", start, end] = LINES.exec(word) ?? [];
  return path ? { kind: "file", path, ...lines(start, end) } : null;
}

/** The tokens in `text`, in order: `@` at the start or after whitespace, then
 * a `"quoted path"` or a run of non-space characters (the same rules as the
 * Rust tokenizers). */
export function mentionTokens(text: string): MentionToken[] {
  const out: MentionToken[] = [];
  const re = /(^|\s)@(?:"([^"\n]+)"((?::\d+(?:-\d+)?)?)|([^\s"]\S*))/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + m[1].length;
    if (m[2] !== undefined) {
      const [, , from, to] = LINES.exec(m[3]) ?? [];
      const ref: MentionRef = { kind: "file", path: m[2], ...lines(from, to) };
      const end = start + m[2].length + m[3].length + 3;
      out.push({ start, end, ref });
      continue;
    }
    const word = m[4].replace(TRAILING_PUNCTUATION, "");
    const ref = refOf(word, m[4]);
    if (ref) out.push({ start, end: start + 1 + word.length, ref });
  }
  return out;
}

/** Whether `handle` names the terminal or tab with this id: its whole id, or
 * its start, without what says its kind (`tab_mentions::names` in Rust). */
export function handleNames(handle: string, id: string): boolean {
  const wanted = handle.toLowerCase();
  const bare = id.slice(id.lastIndexOf(":") + 1).toLowerCase();
  return wanted === bare || (wanted.length >= 6 && bare.startsWith(wanted));
}

const KIND_NAMES = {
  file: "File",
  folder: "Folder",
  thread: "Thread",
  task: "Task",
  terminal: "Terminal",
  browser: "Browser tab",
} as const;

// The chip of something named by a handle. `found`: what it is now; null once
// it's gone, undefined when the app can't say.
function named(
  kind: "thread" | "task" | "terminal" | "browser",
  handle: string,
  found: { label: string; full?: string } | null | undefined,
): MentionChip {
  const name = KIND_NAMES[kind];
  if (found) {
    const { label, full = label } = found;
    return { kind, label, detail: `${name} · ${full}` };
  }
  const label = `${name} ${handle}`;
  if (found === undefined)
    return { kind, label, detail: label, state: "unknown" };
  const gone = kind === "thread" || kind === "task" ? "deleted" : "closed";
  return {
    kind,
    label: `${label} (${gone})`,
    detail: `${name} · ${gone}`,
    state: "gone",
  };
}

export function threadChip(
  handle: string,
  thread: { id: string; label: string } | null | undefined,
): MentionChip {
  const chip = named("thread", handle, thread);
  return thread ? { ...chip, threadId: thread.id } : chip;
}

export function taskChip(
  handle: string,
  task: MentionedTask | null | undefined,
): MentionChip {
  return named("task", handle, task && { label: taskTitle(task) });
}

export function terminalChip(
  handle: string,
  name: string | null | undefined,
): MentionChip {
  return named("terminal", handle, name ? { label: name } : (name as null));
}

export function browserChip(
  handle: string,
  tab: { title: string; address?: string } | null | undefined,
): MentionChip {
  if (!tab) return named("browser", handle, tab);
  const label = tab.title || tab.address || "New tab";
  return named("browser", handle, { label, full: tab.address || label });
}

/** A file's or folder's chip: its name, with the lines it points at, and its
 * whole path on hover. */
export function fileChip(
  ref: Extract<MentionRef, { kind: "file" }>,
  kind: "file" | "folder",
): MentionChip {
  const { path, startLine, endLine } = ref;
  const bare = path.replace(/\/+$/, "");
  const name = bare.slice(bare.lastIndexOf("/") + 1) || bare;
  const range =
    startLine === undefined
      ? ""
      : startLine === endLine
        ? `:${startLine}`
        : `:${startLine}-${endLine}`;
  return {
    kind,
    label: kind === "folder" ? `${name}/` : `${name}${range}`,
    detail: `${KIND_NAMES[kind]} · ${path}`,
  };
}

/** The chip a token about to be dropped into a box will be: what `resolve`
 * makes of it, or else one by its path or handle. Null for what's no mention. */
export function droppedChip(
  token: string,
  resolve: ResolveMention | undefined,
): { ref: MentionRef; chip: MentionChip } | null {
  const ref = mentionTokens(token)[0]?.ref;
  if (!ref) return null;
  const chip =
    resolve?.(ref) ??
    (ref.kind === "file"
      ? fileChip(ref, ref.path.endsWith("/") ? "folder" : "file")
      : named(ref.kind, ref.handle, undefined));
  return { ref, chip };
}

/** A tab that shows a terminal or a page, as a mention reads it. */
export interface MentionTab {
  id: string;
  /** `terminal`: a shell's. An Action's or a background terminal's output tab
   * is `output`. */
  kind: "terminal" | "output" | "browser";
  title: string;
  /** A Browser tab's page. */
  address?: string;
}

/** What a task's chip is made of. */
export type MentionedTask = Pick<BoardTask, "number" | "label" | "title">;

/** What an app has that tokens can name, as it is now. Undefined: not told
 * yet, or not something this app has. */
export interface MentionData {
  thread: (handle: string) => { id: string; label: string } | null | undefined;
  /** Left out by an app that has no boards to look in. */
  task?: (handle: string) => MentionedTask | null | undefined;
  /** The open tabs. Left out by an app that has none of the computer's (the
   * phone), which then can't name a Browser tab. */
  tabs?: readonly MentionTab[];
  shells: readonly TerminalEntry[] | undefined;
  background: readonly BackgroundTerminal[] | undefined;
  actions: readonly Action[] | undefined;
  /** What's in a folder of the checkout, by its path from the checkout on:
   * "" is the checkout. */
  folder: (path: string) => readonly FolderEntry[] | undefined;
}

/** A path's folder and its name there; "" is the checkout. */
export function splitPath(path: string): [folder: string, name: string] {
  const bare = path.replace(/\/+$/, "");
  const at = bare.lastIndexOf("/");
  return [bare.slice(0, Math.max(at, 0)), bare.slice(at + 1)];
}

// Only a path inside the checkout can name a file.
const isInside = (path: string) =>
  !/^([\\/~]|[A-Za-z]:)/.test(path) && !path.split("/").includes("..");

/** What has to be read to resolve the tokens in `text`. */
export function mentionNeeds(text: string) {
  const threads = new Set<string>();
  const tasks = new Set<string>();
  const folders = new Set<string>();
  let terminals = false;
  let browsers = false;
  for (const { ref } of mentionTokens(text)) {
    if (ref.kind === "thread") threads.add(ref.handle);
    else if (ref.kind === "task") tasks.add(ref.handle);
    else if (ref.kind === "terminal") terminals = true;
    else if (ref.kind === "browser") browsers = true;
    else if (ref.kind === "file" && isInside(ref.path)) {
      folders.add(splitPath(ref.path)[0]);
    }
  }
  return {
    threads: [...threads],
    tasks: [...tasks],
    folders: [...folders],
    terminals,
    browsers,
  };
}

// A shell is called what its tab shows, else what the host lists it as.
function shellName(shell: TerminalEntry, tab: MentionTab | undefined): string {
  const numbered = shell.number ? `Terminal ${shell.number}` : "Terminal";
  return tab?.title || shell.name || shell.title || numbered;
}

const runName = (run: BackgroundTerminal) => run.title ?? run.command;

/** A terminal there is to mention, called what its chip will say. `source`: one
 * of the user's shells, an Action's output or an agent's background terminal. */
export interface MentionableTerminal {
  id: string;
  name: string;
  source: "shell" | "action" | "background";
}

/** The terminals there are to mention, as the `@` menu lists them: the shells,
 * the Actions that have output to read, and the background terminals. */
export function mentionableTerminals({
  tabs = [],
  shells = [],
  actions = [],
  background = [],
}: Pick<
  MentionData,
  "tabs" | "shells" | "actions" | "background"
>): MentionableTerminal[] {
  return [
    ...shells.map((shell) => ({
      id: shell.terminalId,
      name: shellName(
        shell,
        tabs.find((t) => t.id === shell.terminalId),
      ),
      source: "shell" as const,
    })),
    ...actions
      .filter((action) => action.run)
      .map(({ id, name }) => ({ id, name, source: "action" as const })),
    ...background.map((run) => ({
      id: run.id,
      name: runName(run),
      source: "background" as const,
    })),
  ];
}

/** The terminal a handle names: a shell, an Action, an agent's background
 * terminal, or only a tab of one (a shell of another checkout). */
export type NamedTerminal = { id: string; name: string } & (
  | { source: "shell"; shell: TerminalEntry }
  | { source: "action" | "background" | "tab" }
);

/** Null once it's closed, undefined when the app can't say yet. A background
 * terminal ends with the app, whatever tab is left of it. */
export function terminalNamed(
  data: Pick<MentionData, "tabs" | "shells" | "background" | "actions">,
  handle: string,
): NamedTerminal | null | undefined {
  const { tabs = [], shells, background, actions } = data;
  const tab = tabs.find(
    (t) => t.kind !== "browser" && handleNames(handle, t.id),
  );
  const shell = shells?.find((s) => handleNames(handle, s.terminalId));
  if (shell) {
    const name = shellName(shell, tab);
    return { source: "shell", id: shell.terminalId, name, shell };
  }
  const run = background?.find((t) => handleNames(handle, t.id));
  if (run) return { source: "background", id: run.id, name: runName(run) };
  const action = actions?.find((a) => handleNames(handle, a.id));
  if (action) return { source: "action", id: action.id, name: action.name };
  // A shell of another checkout, which the host reads all the same.
  if (tab?.kind === "terminal") {
    return { source: "tab", id: tab.id, name: tab.title };
  }
  return shells && background && actions ? null : undefined;
}

/** The Browser tab a handle names: null once it's closed, undefined in an app
 * that has none of them (the phone). */
export function browserTabNamed(
  tabs: MentionData["tabs"],
  handle: string,
): MentionTab | null | undefined {
  const tab = tabs?.find(
    (t) => t.kind === "browser" && handleNames(handle, t.id),
  );
  return tab ?? (tabs && null);
}

/** Whether a click on this chip has something to open: not one that's gone or
 * that the app can't name, and a folder has nothing to show. */
export function canOpenMention(chip: MentionChip): boolean {
  return chip.state === undefined && chip.kind !== "folder";
}

export function mentionResolver(data: MentionData): ResolveMention {
  return (ref) => {
    switch (ref.kind) {
      case "thread":
        return threadChip(ref.handle, data.thread(ref.handle));
      case "task":
        return taskChip(ref.handle, data.task?.(ref.handle));
      case "terminal": {
        const found = terminalNamed(data, ref.handle);
        // Null (closed) and undefined (not told yet) say different things.
        return terminalChip(ref.handle, found === null ? null : found?.name);
      }
      case "browser":
        return browserChip(ref.handle, browserTabNamed(data.tabs, ref.handle));
      case "file": {
        if (!isInside(ref.path)) return null;
        const [folder, name] = splitPath(ref.path);
        const entry = data.folder(folder)?.find((e) => e.name === name);
        return entry ? fileChip(ref, entry.isDir ? "folder" : "file") : null;
      }
    }
  };
}

/** What a sent message will list as mentioned, as the host's copy of it does:
 * what's there of what its tokens name. */
export interface Mentioned {
  files?: string[];
  threads?: string[];
  terminals?: TabMention[];
  browsers?: TabMention[];
  tasks?: TabMention[];
}

export function mentionedIn(text: string, resolve: ResolveMention): Mentioned {
  const files = new Set<string>();
  const threads = new Set<string>();
  const tabs = {
    terminal: new Map<string, TabMention>(),
    browser: new Map<string, TabMention>(),
    task: new Map<string, TabMention>(),
  };
  for (const { ref } of mentionTokens(text)) {
    const chip = resolve(ref);
    if (!chip || chip.state) continue;
    if (ref.kind === "file") {
      files.add(ref.path);
    } else if (ref.kind === "thread") {
      if (chip.threadId) threads.add(chip.threadId);
    } else {
      const { handle } = ref;
      tabs[ref.kind].set(handle, { handle, title: chip.label });
    }
  }
  return {
    ...(files.size > 0 ? { files: [...files] } : {}),
    ...(threads.size > 0 ? { threads: [...threads] } : {}),
    ...(tabs.terminal.size > 0
      ? { terminals: [...tabs.terminal.values()] }
      : {}),
    ...(tabs.browser.size > 0 ? { browsers: [...tabs.browser.values()] } : {}),
    ...(tabs.task.size > 0 ? { tasks: [...tabs.task.values()] } : {}),
  };
}
