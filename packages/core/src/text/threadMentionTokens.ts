// `@thread:<handle>` tokens in an agent's reply: where an agent points the
// user at a thread (the summary of a thread mention and `read_thread`'s header
// tell it to write one). Unlike a sent message's mentions (`threads`, from
// its trailer: `splitInlineMentions`), nothing lists what a reply names, so
// a token here is only a candidate: `remarkThreadMentionTokens` marks each one, and the
// transcript resolves its handle against the threads it knows
// (`threadIdsForHandle`, `useThreadHandle`), drawing a chip for one it finds and
// the token as written for any other.

import {
  looksLikeHandle,
  TRAILING_PUNCTUATION,
  threadMentionHandle,
} from "./mentions.ts";

// One `@thread:<handle>` token: its handle, the text it was written as
// ("@thread:1a2b3c4d"), and whether it was an inline code span of its own
// (`` `@thread:1a2b3c4d` ``), so an unknown one shows as it was written.
export interface ThreadMentionToken {
  handle: string;
  text: string;
  kind: "text" | "code";
}

// The handle of `token` ("thread:1a2b3c4d", after its `@`; an older reply's
// "chat:1a2b3c4d" too), if it is one: hex digits and dashes, at least six
// (`looksLikeHandle`).
function handleOf(token: string): string | null {
  const handle = threadMentionHandle(token);
  return handle && looksLikeHandle(handle) ? handle : null;
}

// `text` cut into plain runs and the `@thread:<handle>` tokens in it, by the
// rules a sent message's are found by (`splitInlineMentions`): `@` at the
// start or after whitespace, trailing punctuation stays text, and anything
// else glued on makes it not a token.
export function splitThreadMentionTokens(
  text: string,
): (string | ThreadMentionToken)[] {
  const out: (string | ThreadMentionToken)[] = [];
  const re = /(^|\s)@(\S+)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const token = m[2].replace(TRAILING_PUNCTUATION, "");
    const handle = handleOf(token);
    if (!handle) continue;
    const at = m.index + m[1].length;
    if (at > last) out.push(text.slice(last, at));
    out.push({ handle, text: `@${token}`, kind: "text" });
    last = at + 1 + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// The link an inline code span is, when it holds the token and nothing else
// (agents put ids in backticks); `null` for any other code.
export function inlineCodeThreadMentionToken(
  code: string,
): ThreadMentionToken | null {
  const handle = code.startsWith("@") ? handleOf(code.slice(1)) : null;
  return handle ? { handle, text: code, kind: "code" } : null;
}

// The threads among `ids` (full ids) that `handle` names: the whole id, or
// its start (`messaging::by_handle`). One is a match; more is ambiguous.
export function threadIdsForHandle(
  handle: string,
  ids: Iterable<string>,
): string[] {
  const lower = handle.toLowerCase();
  const out = new Set<string>();
  for (const id of ids) if (id.startsWith(lower)) out.add(id);
  return [...out];
}

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName: string; hProperties: ThreadMentionToken };
}

function linkNode(link: ThreadMentionToken): MdNode {
  return {
    type: "threadmentiontoken",
    children: [],
    data: { hName: "threadmentiontoken", hProperties: link },
  };
}

// Node types whose text is never a link: code is left as written, and a
// link's text already points somewhere.
const SKIP = new Set(["code", "link", "linkReference", "html"]);

function walk(node: MdNode) {
  if (!node.children) return;
  node.children = node.children.flatMap((child): MdNode[] => {
    if (child.type === "inlineCode") {
      const link = inlineCodeThreadMentionToken(child.value ?? "");
      return [link ? linkNode(link) : child];
    }
    if (
      child.type === "text" &&
      child.value &&
      /@(thread|chat):/.test(child.value)
    ) {
      return splitThreadMentionTokens(child.value).map((part) =>
        typeof part === "string"
          ? { type: "text", value: part }
          : linkNode(part),
      );
    }
    if (!SKIP.has(child.type)) walk(child);
    return [child];
  });
}

// Remark step: each `@thread:<handle>` token in plain text, and each inline
// code span that is exactly one, becomes a `threadmentiontoken` element (its
// `ThreadMentionToken` as properties), for `Markdown` to draw through
// `ThreadMentionTokenContext`. Fenced code, other code spans and link text are left
// alone. Pure and cheap (one walk over the text nodes), so a streamed reply
// re-parsing on every chunk stays fast.
export function remarkThreadMentionTokens() {
  return walk;
}
