// `@path` file mentions (#24) — the frontend half of `src-tauri/src/mentions.rs`.
// The backend reads every `@path` in a sent message and stores the message
// with a trailer naming them (`MENTIONS_OPEN`, plus the attached contents for
// our own agent loop); the transcript shows the text before it and the paths
// as chips.

// Must match `mentions::MENTIONS_OPEN` in Rust.
const MENTIONS_OPEN = "\n\n<ai-leash-mentions paths='";
// Must match `board::chat_refs::CHAT_REFS_OPEN` in Rust: the `@chat:`
// references' trailer, naming the chats' full ids. It comes before the
// mentions trailer when a message has both.
const CHAT_REFS_OPEN = "\n\n<ai-leash-chat-refs ids='";

// The JSON list of strings right after `open` in `content`, or [] without
// one.
function trailerList(content: string, open: string): string[] {
  const at = content.indexOf(open);
  if (at < 0) return [];
  const rest = content.slice(at + open.length);
  try {
    const parsed: unknown = JSON.parse(rest.slice(0, rest.indexOf("'>")));
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // A malformed trailer still gets hidden; just no chips.
  }
  return [];
}

// A stored user message split into what was typed, the mentioned paths and
// the referenced chats' ids.
export function splitMentions(content: string): {
  text: string;
  mentions: string[];
  chats: string[];
} {
  const ats = [MENTIONS_OPEN, CHAT_REFS_OPEN]
    .map((open) => content.indexOf(open))
    .filter((at) => at >= 0);
  if (ats.length === 0) return { text: content, mentions: [], chats: [] };
  return {
    text: content.slice(0, Math.min(...ats)),
    mentions: trailerList(content, MENTIONS_OPEN),
    chats: trailerList(content, CHAT_REFS_OPEN),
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

// "Mention in chat" from the file tree: the composer that's mounted (the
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

// What a dragged chat carries (a sidebar row's HTML5 drag): its full
// conversation id. Tabs and board cards drag with dnd-kit instead and reach
// the composer through `lib/chatDrop.ts`, which also handles this one.
export const CHAT_DRAG_TYPE = "application/x-ai-leash-chat";

// Must match `messaging::HANDLE_LEN` in Rust (`board/messaging.rs`).
const CHAT_HANDLE_LEN = 8;

// A chat's handle: the start of its id, as `messaging::handle` cuts it (by
// characters), which `list_chats` shows and `read_chat`/`send_message` take.
export function chatHandle(conversationId: string): string {
  return Array.from(conversationId).slice(0, CHAT_HANDLE_LEN).join("");
}

// How a referenced chat is written into a message: `@chat:<handle>`, which
// the backend resolves on send (Task 152).
export function chatMentionToken(conversationId: string): string {
  return `@chat:${chatHandle(conversationId)}`;
}

// Chat tokens put in a composer this session (dropped, from "Reference in
// chat" or picked in the `@` menu), by the path `mentionSpans` reads them as
// (`chat:<handle>`), so Backspace takes one out whole like a picked file,
// and a just-sent message shows its chips before the stored copy, with the
// backend's own list, is read back. Kept apart from the picked paths: they
// aren't files, so no file chip for them.
const pickedChats = new Map<string, string>();

export function rememberChatMention(conversationId: string) {
  pickedChats.set(chatMentionToken(conversationId).slice(1), conversationId);
}

export function isPickedChatMention(path: string): boolean {
  return pickedChats.has(path);
}

// The full ids of the picked chats `text` has a token for.
export function pickedChatsIn(text: string): string[] {
  const seen = new Set<string>();
  for (const { path } of mentionSpans(text)) {
    const id = pickedChats.get(path.replace(/[,.;:!?)'"]+$/, ""));
    if (id) seen.add(id);
  }
  return [...seen];
}

// What a token's trailing punctuation is ("see @chat:1a2b3c4d."): text,
// not part of the token.
export const TRAILING_PUNCTUATION = /[,.;:!?)'"]+$/;

// Whether `handle` could name a chat by its id's start: hex digits and
// dashes, at least six of them, as `messaging::looks_like_handle` has it.
export function looksLikeHandle(handle: string): boolean {
  return handle.length >= 6 && /^[0-9a-f-]+$/i.test(handle);
}

// The one of `chats` (full ids) that `handle` names: the whole id, or its
// start (`messaging::by_handle`).
function chatForHandle(
  handle: string,
  chats: readonly string[],
): string | undefined {
  const lower = handle.toLowerCase();
  return chats.find(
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

// One `@chat:<handle>` token in a sent message that names one of its
// referenced `chats` (`splitMentions`): `chat` is the chat's full id.
export interface InlineChatRef {
  chat: string;
  handle: string;
}

export function isInlineChatRef(
  part: string | InlineMention | InlineChatRef,
): part is InlineChatRef {
  return typeof part !== "string" && "chat" in part;
}

// `text` cut into plain runs and the mention tokens in it that name one of
// `mentions` (the paths the backend attached — see `splitMentions`) or one
// of `chats` (the referenced chats' ids: an `@chat:<handle>` token whose
// handle starts one of them). A token's trailing punctuation stays text;
// `@` tokens naming anything else stay text too.
export function splitInlineMentions(
  text: string,
  mentions: readonly string[],
  chats: readonly string[] = [],
): (string | InlineMention | InlineChatRef)[] {
  const known = new Set(mentions);
  const out: (string | InlineMention | InlineChatRef)[] = [];
  const re = /(^|\s)@(?:"([^"]+)"(\S*)|(\S+))/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const at = m.index + m[1].length;
    let part: InlineMention | InlineChatRef | null = null;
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
      const handle = token.startsWith("chat:") ? token.slice(5) : null;
      const chat = handle ? chatForHandle(handle, chats) : undefined;
      const parts = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(token);
      if (handle && chat) {
        part = { chat, handle };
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
