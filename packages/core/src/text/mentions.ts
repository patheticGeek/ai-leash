// `@path` file mentions (#24) — the frontend half of `crates/core/src/mentions.rs`.
// The backend reads every `@path` in a sent message and stores the message
// with a trailer naming them (`MENTIONS_OPEN`, plus the attached contents for
// our own agent loop); the transcript shows the text before it and the paths
// as chips. `@thread:`, `@terminal:` and `@browser:` mentions work the same way,
// with trailers of their own.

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

// The terminals or Browser tabs a trailer names. Not one inside an attached
// file, which comes last.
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
// mentioned threads' ids, and the mentioned terminals and Browser tabs.
export function splitMentions(content: string): {
  text: string;
  mentions: string[];
  threads: string[];
  terminals: TabMention[];
  browsers: TabMention[];
} {
  const ats = [
    MENTIONS_OPEN,
    THREAD_MENTIONS_OPEN,
    ...LEGACY_THREAD_MENTIONS_OPENS,
    TERMINAL_MENTIONS_OPEN,
    BROWSER_MENTIONS_OPEN,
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
  };
}

// How a picked path is written into the message: `@path`, quoted when it
// has whitespace (the backend's tokenizer reads `@"…"` as one path).
export function mentionToken(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

// The `@path` tokens in `text` (same rules as the Rust tokenizer): `@` at
// the start or after whitespace, then a `"quoted path"` or a run of
// non-space characters. `start`/`end` are the token's span in `text`.
export function mentionSpans(
  text: string,
): { path: string; start: number; end: number }[] {
  const out: { path: string; start: number; end: number }[] = [];
  const re = /(^|\s)@(?:"([^"]+)"|(\S+))/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + m[1].length;
    out.push({ path: m[2] ?? m[3], start, end: m.index + m[0].length });
  }
  return out;
}

// Paths picked in a composer this session, from the `@` menu or the file
// tree (folders end in "/"): Backspace takes one out whole, and a just-sent
// message shows its chips before the stored copy, with the backend's own
// list, is read back.
const picked = new Set<string>();

export function rememberMention(path: string) {
  picked.add(path);
}

export function isPickedMention(path: string): boolean {
  return picked.has(path);
}

export function pickedMentionsIn(text: string): string[] {
  const seen = new Set<string>();
  for (const { path } of mentionSpans(text)) {
    const clean = path.replace(/[,.;:!?)'"]+$/, "");
    // `@path:12` / `@path:12-18` (a review comment's lines) is the file.
    const unranged = clean.replace(/:\d+(-\d+)?$/, "");
    const hit = [path, clean, unranged].find((p) => picked.has(p));
    if (hit) seen.add(hit);
  }
  return [...seen];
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

// The picked mention (a file's, a thread's, a terminal's or a Browser tab's)
// that ends right at `caret`, which Backspace takes out whole.
export function pickedMentionBefore(
  text: string,
  caret: number,
): { start: number; end: number } | null {
  const span = mentionSpans(text).find(
    (s) =>
      s.end === caret &&
      (isPickedMention(s.path) ||
        isPickedThreadMention(s.path) ||
        isPickedTabMention(s.path)),
  );
  return span ?? null;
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

// Thread tokens put in a composer this session (dropped, from "Mention in
// thread" or picked in the `@` menu), by the path `mentionSpans` reads them as
// (`thread:<handle>`), so Backspace takes one out whole like a picked file,
// and a just-sent message shows its chips before the stored copy, with the
// backend's own list, is read back. Kept apart from the picked paths: they
// aren't files, so no file chip for them.
const pickedThreads = new Map<string, string>();

export function rememberThreadMention(threadId: string) {
  pickedThreads.set(threadMentionText(threadId).slice(1), threadId);
}

export function isPickedThreadMention(path: string): boolean {
  return pickedThreads.has(path);
}

// The full ids of the picked threads `text` has a token for.
export function pickedThreadsIn(text: string): string[] {
  const seen = new Set<string>();
  for (const { path } of mentionSpans(text)) {
    const id = pickedThreads.get(path.replace(/[,.;:!?)'"]+$/, ""));
    if (id) seen.add(id);
  }
  return [...seen];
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

// Terminal and Browser tab tokens put in a composer this session, by the path
// `mentionSpans` reads them as (`terminal:<handle>`), for what `pickedThreads`
// is for.
const pickedTabs = new Map<string, TabMention & { kind: TabMentionKind }>();

export function rememberTabMention(
  kind: TabMentionKind,
  tabId: string,
  title: string,
) {
  const handle = tabHandle(tabId);
  pickedTabs.set(`${kind}:${handle}`, { kind, handle, title });
}

export function isPickedTabMention(path: string): boolean {
  return pickedTabs.has(path);
}

// The picked terminals and Browser tabs `text` has a token for.
export function pickedTabsIn(text: string): {
  terminals: TabMention[];
  browsers: TabMention[];
} {
  const seen = new Set<string>();
  for (const { path } of mentionSpans(text)) {
    const token = path.replace(TRAILING_PUNCTUATION, "");
    if (pickedTabs.has(token)) seen.add(token);
  }
  const of = (kind: TabMentionKind) =>
    [...seen].flatMap((token) => {
      const tab = pickedTabs.get(token);
      return tab?.kind === kind
        ? [{ handle: tab.handle, title: tab.title }]
        : [];
    });
  return { terminals: of("terminal"), browsers: of("browser") };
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

// One `@terminal:<handle>` or `@browser:<handle>` token in a sent message that
// names one of its mentioned terminals or Browser tabs.
export interface InlineTabMention extends TabMention {
  tab: TabMentionKind;
}

export function isInlineTabMention(part: InlinePart): part is InlineTabMention {
  return typeof part !== "string" && "tab" in part;
}

export type InlinePart =
  | string
  | InlineMention
  | InlineThreadMention
  | InlineTabMention;

// The mentioned terminals and tabs as `splitInlineMentions` takes them.
export function tabMentionsOf(
  terminals: readonly TabMention[] = [],
  browsers: readonly TabMention[] = [],
): InlineTabMention[] {
  return [
    ...terminals.map((m) => ({ tab: "terminal" as const, ...m })),
    ...browsers.map((m) => ({ tab: "browser" as const, ...m })),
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
