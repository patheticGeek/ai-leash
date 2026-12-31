// `@path` file mentions (#24) — the frontend half of `crates/core/src/mentions.rs`.
// The backend reads every `@path` in a sent message and stores the message
// with a trailer naming them (`MENTIONS_OPEN`, plus the attached contents for
// our own agent loop); the transcript shows the text before it and the paths
// as chips. `@thread:`, `@task:`, `@terminal:` and `@browser:` mentions work the
// same way, with trailers of their own.

import type { TabMention } from "../types/generated/host.ts";

// Must match `mentions::MENTIONS_OPEN` in Rust.
const MENTIONS_OPEN = "\n\n<ai-leash-mentions paths='";
// Must match `board::thread_mentions::THREAD_MENTIONS_OPEN` in Rust: the
// `@thread:` mentions' trailer, naming the threads' full ids. It comes before
// the mentions trailer when a message has both. Messages stored before the
// rename carry an older name (`LEGACY_THREAD_MENTIONS_OPENS`, as in Rust).
const THREAD_MENTIONS_OPEN = "\n\n<ai-leash-thread-mentions ids='";
const LEGACY_THREAD_MENTIONS_OPENS = [
  "\n\n<ai-leash-chat-refs ids='",
  "\n\n<ai-leash-thread-refs ids='",
];
// Must match `tab_mentions::TERMINAL_MENTIONS_OPEN` and
// `BROWSER_MENTIONS_OPEN` in Rust. They come after the thread mentions' trailer
// and before the file mentions' one.
const TERMINAL_MENTIONS_OPEN = "\n\n<ai-leash-terminal-mentions items='";
const BROWSER_MENTIONS_OPEN = "\n\n<ai-leash-browser-mentions items='";
// Must match `board::task_mentions::TASK_MENTIONS_OPEN` in Rust. It comes right
// after the thread mentions' trailer.
const TASK_MENTIONS_OPEN = "\n\n<ai-leash-task-mentions items='";

// The JSON list right after `open` in `content`, or [] without one.
function trailerJson(content: string, open: string): unknown[] {
  const at = content.indexOf(open);
  if (at < 0) return [];
  const rest = content.slice(at + open.length);
  try {
    const parsed: unknown = JSON.parse(rest.slice(0, rest.indexOf("'>")));
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // A malformed trailer still gets hidden; just no chips.
  }
  return [];
}

function trailerList(content: string, open: string): string[] {
  return trailerJson(content, open).map(String);
}

// The terminals, Browser tabs or tasks a trailer names. Not one inside an
// attached file, which comes last.
function trailerTabs(content: string, open: string): TabMention[] {
  const head = content.split(MENTIONS_OPEN)[0];
  return trailerJson(head, open).flatMap((item) => {
    const { handle, title } = (item ?? {}) as Record<string, unknown>;
    return typeof handle === "string" && typeof title === "string"
      ? [{ handle, title }]
      : [];
  });
}

// A stored user message split into what was typed, the mentioned paths, the
// mentioned threads' ids, and the mentioned terminals, Browser tabs and tasks.
export function splitMentions(content: string): {
  text: string;
  mentions: string[];
  threads: string[];
  terminals: TabMention[];
  browsers: TabMention[];
  tasks: TabMention[];
} {
  const ats = [
    MENTIONS_OPEN,
    THREAD_MENTIONS_OPEN,
    ...LEGACY_THREAD_MENTIONS_OPENS,
    TERMINAL_MENTIONS_OPEN,
    BROWSER_MENTIONS_OPEN,
    TASK_MENTIONS_OPEN,
  ]
    .map((open) => content.indexOf(open))
    .filter((at) => at >= 0);
  if (ats.length === 0) {
    return {
      text: content,
      mentions: [],
      threads: [],
      terminals: [],
      browsers: [],
      tasks: [],
    };
  }
  return {
    text: content.slice(0, Math.min(...ats)),
    mentions: trailerList(content, MENTIONS_OPEN),
    threads: [
      ...[THREAD_MENTIONS_OPEN, ...LEGACY_THREAD_MENTIONS_OPENS].flatMap(
        (open) => trailerList(content, open),
      ),
    ],
    terminals: trailerTabs(content, TERMINAL_MENTIONS_OPEN),
    browsers: trailerTabs(content, BROWSER_MENTIONS_OPEN),
    tasks: trailerTabs(content, TASK_MENTIONS_OPEN),
  };
}

// How a picked path is written into the message: `@path`, quoted when it
// has whitespace (the backend's tokenizer reads `@"…"` as one path).
export function mentionToken(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

// The `@query` being typed right before `caret`, if any, and where its `@` is.
export function mentionQueryAt(
  text: string,
  caret: number,
): { query: string; start: number } | null {
  const query = /(^|\s)@([^\s"@]*)$/.exec(text.slice(0, caret))?.[2];
  return query === undefined
    ? null
    : { query, start: caret - query.length - 1 };
}

// `mention` in the place of the `@query` that begins at `start` and what's left
// of its word after `caret`, and where the caret goes.
export function placeMention(
  text: string,
  start: number,
  caret: number,
  mention: string,
): { text: string; caret: number } {
  const token = `${mention} `;
  const after = text.slice(caret).replace(/^\S*/, "").replace(/^ /, "");
  return {
    text: text.slice(0, start) + token + after,
    caret: start + token.length,
  };
}

// `mention` written in at `at`, spaced off from what's before it, and where the
// caret goes: what a drop or "Mention in thread" does.
export function insertMentionAt(
  text: string,
  at: number,
  mention: string,
): { text: string; caret: number } {
  const head = text.slice(0, at);
  const pad = head && !/\s$/.test(head) ? " " : "";
  const token = `${pad}${mention} `;
  return { text: head + token + text.slice(at), caret: at + token.length };
}

// "Mention in thread" from the file tree: the composer that's mounted (the
// latest to subscribe) inserts the path.
type Listener = (path: string) => void;
const listeners: Listener[] = [];

export function onMentionRequest(listener: Listener): () => void {
  listeners.push(listener);
  return () => {
    const i = listeners.indexOf(listener);
    if (i >= 0) listeners.splice(i, 1);
  };
}

export function requestMention(path: string) {
  listeners[listeners.length - 1]?.(path);
}

// What a file-tree row puts on a drag, read by the composer on drop.
export const MENTION_DRAG_TYPE = "application/x-ai-leash-path";

// What a dragged thread carries (a nav panel row's HTML5 drag): its full
// thread id. Tabs and board cards drag with dnd-kit instead and reach
// the composer through `lib/threadDrop.ts`, which also handles this one.
export const THREAD_DRAG_TYPE = "application/x-ai-leash-thread";

// Must match `messaging::HANDLE_LEN` in Rust (`board/messaging.rs`).
const THREAD_HANDLE_LEN = 8;

// A thread's handle: the start of its id, as `messaging::handle` cuts it (by
// characters), which `list_threads` shows and `read_thread`/`send_message` take.
export function threadHandle(threadId: string): string {
  return Array.from(threadId).slice(0, THREAD_HANDLE_LEN).join("");
}

// How a mentioned thread is written into a message: `@thread:<handle>`, which
// the backend resolves on send (Task 152).
export function threadMentionText(threadId: string): string {
  return `@thread:${threadHandle(threadId)}`;
}

// What follows `thread:` in a mention token (after its `@`), or null when it
// isn't one. Messages written before the rename to threads say `chat:`,
// which still counts.
export function threadMentionHandle(token: string): string | null {
  for (const prefix of ["thread:", "chat:"]) {
    if (token.startsWith(prefix)) return token.slice(prefix.length);
  }
  return null;
}

// A terminal tab (a shell, an Action's output, a background terminal) or a
// Browser tab, as a message mentions it.
export type TabMentionKind = "terminal" | "browser";

// The handle of a terminal or a Browser tab: the start of its id, without what
// says its kind (`terminal:…`, `browser:…`). The backend resolves it on send
// (`tab_mentions::names` in Rust).
export function tabHandle(tabId: string): string {
  return Array.from(tabId.slice(tabId.lastIndexOf(":") + 1))
    .slice(0, THREAD_HANDLE_LEN)
    .join("");
}

export function tabMentionText(kind: TabMentionKind, tabId: string): string {
  return `@${kind}:${tabHandle(tabId)}`;
}

// How a mentioned task is written into a message: `@task:` and the start of its
// id, which names it on any project's board (`db::task_by_handle` in Rust).
export function taskMentionText(taskId: string): string {
  return `@task:${threadHandle(taskId)}`;
}

// What a token's trailing punctuation is ("see @thread:1a2b3c4d."): text,
// not part of the token.
export const TRAILING_PUNCTUATION = /[,.;:!?)'"]+$/;

// Whether `handle` could name a thread by its id's start: hex digits and
// dashes, at least six of them, as `messaging::looks_like_handle` has it.
export function looksLikeHandle(handle: string): boolean {
  return handle.length >= 6 && /^[0-9a-f-]+$/i.test(handle);
}

// The one of `threads` (full ids) that `handle` names: the whole id, or its
// start (`messaging::by_handle`).
function threadForHandle(
  handle: string,
  threads: readonly string[],
): string | undefined {
  const lower = handle.toLowerCase();
  return threads.find(
    (id) => id === handle || (looksLikeHandle(handle) && id.startsWith(lower)),
  );
}

// One `@path` / `@path:12` / `@path:12-18` token in a sent message that
// names one of its attached `mentions`; `startLine`/`endLine` are its
// lines, when it had them.
export interface InlineMention {
  path: string;
  startLine?: number;
  endLine?: number;
}

function linesOf(start?: string, end?: string) {
  if (!start) return {};
  const startLine = Number(start);
  return { startLine, endLine: end ? Number(end) : startLine };
}

// One `@thread:<handle>` token in a sent message that names one of its
// mentioned `threads` (`splitMentions`): `thread` is the thread's full id.
export interface InlineThreadMention {
  thread: string;
  handle: string;
}

export function isInlineThreadMention(
  part: InlinePart,
): part is InlineThreadMention {
  return typeof part !== "string" && "thread" in part;
}

// One `@terminal:<handle>`, `@browser:<handle>` or `@task:<handle>` token in a
// sent message that names one of its mentioned terminals, Browser tabs or tasks.
export interface InlineTabMention extends TabMention {
  tab: TabMentionKind | "task";
}

export function isInlineTabMention(part: InlinePart): part is InlineTabMention {
  return typeof part !== "string" && "tab" in part;
}

export type InlinePart =
  | string
  | InlineMention
  | InlineThreadMention
  | InlineTabMention;

// The mentioned terminals, tabs and tasks as `splitInlineMentions` takes them.
export function tabMentionsOf(
  terminals: readonly TabMention[] = [],
  browsers: readonly TabMention[] = [],
  tasks: readonly TabMention[] = [],
): InlineTabMention[] {
  return [
    ...terminals.map((m) => ({ tab: "terminal" as const, ...m })),
    ...browsers.map((m) => ({ tab: "browser" as const, ...m })),
    ...tasks.map((m) => ({ tab: "task" as const, ...m })),
  ];
}

// `text` cut into plain runs and the mention tokens in it that name one of
// `mentions` (the paths the backend attached — see `splitMentions`), one of
// `threads` (the mentioned threads' ids: an `@thread:<handle>` token whose
// handle starts one of them) or one of `tabs` (`tabMentionsOf`). A token's
// trailing punctuation stays text; `@` tokens naming anything else stay text
// too.
export function splitInlineMentions(
  text: string,
  mentions: readonly string[],
  threads: readonly string[] = [],
  tabs: readonly InlineTabMention[] = [],
): InlinePart[] {
  const known = new Set(mentions);
  const tagged = new Map(
    tabs.map((t) => [`${t.tab}:${t.handle}`.toLowerCase(), t]),
  );
  const out: InlinePart[] = [];
  const re = /(^|\s)@(?:"([^"]+)"(\S*)|(\S+))/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const at = m.index + m[1].length;
    let part: Exclude<InlinePart, string> | null = null;
    let length = 0;
    if (m[2] !== undefined) {
      const lines = /^:(\d+)(?:-(\d+))?/.exec(m[3]);
      if (known.has(m[2])) {
        part = { path: m[2], ...linesOf(lines?.[1], lines?.[2]) };
        length = 1 + m[2].length + 2 + (lines?.[0].length ?? 0);
      }
    } else {
      const token = m[4].replace(TRAILING_PUNCTUATION, "");
      // Before the file's `:12` lines, which an all-digit handle would
      // pass for.
      const handle = threadMentionHandle(token);
      const thread = handle ? threadForHandle(handle, threads) : undefined;
      const parts = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(token);
      // Before the lines too, for an all-digit handle.
      const tab = tagged.get(token.toLowerCase());
      if (tab) {
        part = tab;
      } else if (handle && thread) {
        part = { thread, handle };
      } else if (parts && known.has(parts[1])) {
        part = { path: parts[1], ...linesOf(parts[2], parts[3]) };
      }
      length = 1 + token.length;
    }
    if (!part) continue;
    if (at > last) out.push(text.slice(last, at));
    out.push(part);
    last = at + length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
