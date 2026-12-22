// Scrubbing a scenario of who recorded it, before it's published: the
// user's home folder becomes `/home/you` and their username `you`, and an
// absolute path outside the project is cut down to its last part
// (`…/notes.md`), so a demo doesn't show other projects' names or files.
//
// The rules, per string:
//
// 1. An absolute path (`/a/b…`, two parts or more, so `/compact` isn't
//    one; `~/a…`; `C:\a\b…`) outside the project root and outside the
//    system folders (`/usr`, `/etc`, `/bin`, `/tmp`, …) becomes `…/<last
//    part>`. The home folder itself stays, for rule 2.
// 2. The home folder's path becomes `/home/you` (`C:\Users\you` on
//    Windows), wherever it appears.
// 3. The username, as a whole word, becomes `you`.
//
// Only what a scenario shows is scrubbed (titles, event payloads, typed
// text), never its structure (types, ids of steps).

import type {
  DemoEvent,
  DemoScenario,
  DemoScene,
  DemoStep,
  DemoThreadMeta,
  UserAction,
} from "./scenario.ts";

export const NEUTRAL_HOME = "/home/you";
export const NEUTRAL_WINDOWS_HOME = "C:\\Users\\you";
export const NEUTRAL_USER = "you";

export interface ScrubOptions {
  // The user's home folder (`/home/ada`, `C:\Users\ada`).
  home: string;
  // Their username; the home folder's last part by default.
  username?: string;
  // The thread's project (or worktree) root: paths inside it stay.
  projectRoot?: string | null;
}

const SYSTEM_ROOTS = [
  "/usr/",
  "/bin/",
  "/sbin/",
  "/etc/",
  "/lib/",
  "/lib64/",
  "/opt/",
  "/dev/",
  "/proc/",
  "/sys/",
  "/tmp/",
];

// A path's characters: no whitespace, quotes, brackets or separators of
// prose.
const SEG = String.raw`[^\s/\\"'\`<>()\[\]{}|,;:*?]+`;
// `/a/b…` not inside a word, a URL or another path; `~/a…`; `C:\a\b…`.
const PATH = new RegExp(
  String.raw`(?<![\w.~:/\\-])/(?:${SEG}/)+(?:${SEG})?` +
    String.raw`|(?<![\w/\\])~/(?:${SEG}/)*${SEG}` +
    String.raw`|(?<![\w])[A-Za-z]:\\(?:${SEG}\\)+(?:${SEG})?`,
  "g",
);

function trimTrailingDots(path: string): [string, string] {
  const m = /\.+$/.exec(path);
  return m && m.index > 0 ? [path.slice(0, m.index), m[0]] : [path, ""];
}

function withoutTrailingSep(path: string): string {
  return path.length > 1 ? path.replace(/[/\\]+$/, "") : path;
}

function isWithin(path: string, root: string): boolean {
  const r = withoutTrailingSep(root);
  return path === r || path.startsWith(`${r}/`) || path.startsWith(`${r}\\`);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function scrubText(text: string, options: ScrubOptions): string {
  const home = withoutTrailingSep(options.home);
  const isWindows = /^[A-Za-z]:\\/.test(home);
  const username =
    options.username ?? home.split(/[/\\]/).filter(Boolean).pop() ?? "";
  const root = options.projectRoot
    ? withoutTrailingSep(options.projectRoot)
    : null;

  // 1. Paths outside the project.
  let out = text.replace(PATH, (match) => {
    const [path, dots] = trimTrailingDots(match);
    const full = path.startsWith("~/") ? home + path.slice(1) : path;
    const bare = withoutTrailingSep(full);
    if (root && isWithin(bare, root)) return match;
    if (bare === home) return match;
    if (!isWithin(bare, home) && SYSTEM_ROOTS.some((s) => full.startsWith(s)))
      return match;
    const last = bare.split(/[/\\]/).filter(Boolean).pop() ?? "";
    return `…/${last}${dots}`;
  });

  // 2. The home folder.
  if (home) {
    const neutral = isWindows ? NEUTRAL_WINDOWS_HOME : NEUTRAL_HOME;
    out = out.split(home).join(neutral);
    // The same folder written with forward slashes (`C:/Users/ada`).
    if (isWindows) {
      out = out
        .split(home.split("\\").join("/"))
        .join(neutral.split("\\").join("/"));
    }
  }

  // 3. The username.
  if (username.length >= 2) {
    out = out.replace(
      new RegExp(`(?<![\\w-])${escapeRegExp(username)}(?![\\w-])`, "g"),
      NEUTRAL_USER,
    );
  }
  return out;
}

// Every string in `value`, scrubbed (keys stay).
export function scrubValue<T>(value: T, options: ScrubOptions): T {
  if (typeof value === "string") return scrubText(value, options) as T;
  if (Array.isArray(value)) {
    return value.map((v) => scrubValue(v, options)) as T;
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubValue(v, options);
    return out as T;
  }
  return value;
}

function scrubMeta(meta: DemoThreadMeta, o: ScrubOptions): DemoThreadMeta {
  return {
    ...meta,
    title: scrubText(meta.title, o),
    ...(meta.project !== undefined
      ? { project: scrubText(meta.project, o) }
      : {}),
  };
}

function scrubEvent(event: DemoEvent, o: ScrubOptions): DemoEvent {
  return { ...event, payload: scrubValue(event.payload, o) } as DemoEvent;
}

function scrubAction(action: UserAction, o: ScrubOptions): UserAction {
  switch (action.type) {
    case "type":
      return { ...action, text: scrubText(action.text, o) };
    case "send":
      return action.attachments
        ? { ...action, attachments: scrubValue(action.attachments, o) }
        : action;
    case "answer_elicitation":
      return { ...action, answer: scrubValue(action.answer, o) };
    case "select_text":
      return action.text !== null
        ? { ...action, text: scrubText(action.text, o) }
        : action;
    case "open_palette":
      return action.query !== undefined
        ? { ...action, query: scrubText(action.query, o) }
        : action;
    default:
      return action;
  }
}

function scrubStep(step: DemoStep, o: ScrubOptions): DemoStep {
  return step.kind === "event"
    ? { ...step, event: scrubEvent(step.event, o) }
    : { ...step, action: scrubAction(step.action, o) };
}

function scrubScene(scene: DemoScene, o: ScrubOptions): DemoScene {
  return {
    ...scene,
    title: scrubText(scene.title, o),
    thread: scrubMeta(scene.thread, o),
    ...(scene.sideThreads
      ? { sideThreads: scene.sideThreads.map((t) => scrubMeta(t, o)) }
      : {}),
    ...(scene.board
      ? {
          board: scene.board.map((c) => ({
            ...c,
            title: scrubText(c.title, o),
          })),
        }
      : {}),
    steps: scene.steps.map((s) => scrubStep(s, o)),
  };
}

export function scrubScenario(
  scenario: DemoScenario,
  options: ScrubOptions,
): DemoScenario {
  return {
    ...scenario,
    title: scrubText(scenario.title, options),
    scenes: scenario.scenes.map((s) => scrubScene(s, options)),
  };
}
