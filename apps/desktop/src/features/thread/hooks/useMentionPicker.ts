import {
  isThreadQuery,
  MENTION_DRAG_TYPE,
  mentionQueryAt,
  mentionToken,
  onMentionRequest,
  pickedMentionBefore,
  placeMention,
  rememberMention,
  rememberTabMention,
  rememberThreadMention,
  tabMentionText,
  threadMentionText,
  threadSourceLabel,
  threadsForQuery,
} from "@ai-leash/core/text";
import type { CheckoutRef } from "@ai-leash/core/types";
import type { ComposerMentions, MentionOption } from "@ai-leash/ui/composer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { qk } from "../../../data/keys";
import { useMentionThreads } from "../../../data/threads";
import { host } from "../../../lib/host";
import type { DropMention } from "../../../lib/threadDrop";
import { fileIcon } from "../../tabs/fileIcon";

// The `@` file picker's data for `ThreadComposer` (#24), which `ComposerView`
// shows as its `mentions`: typing `@` (at the start or after a space) opens it
// over the files and folders of `checkout` (`composer.mentionable_files`,
// fuzzy and `.gitignore`-aware), filtered by what follows the `@` up to the
// caret. Picking writes `@path ` into the text — the message's token for it,
// which Backspace removes whole. Also takes paths from outside the box: the
// file tree's "Mention in thread" (`requestMention`) and a row dropped on it,
// and writes in what's dropped on the composer or sent by "Mention in thread"
// (`insertMention`, `lib/threadDrop.ts`): a thread's `@thread:<handle> `, a
// file tab's `@path `, a terminal's `@terminal:<handle> ` or a Browser tab's
// `@browser:<handle> `.
// After the files it lists the threads whose title matches: the threads of
// `threadId`'s project and its own side threads (`useMentionThreads`; those of
// `checkout`'s project for a new thread, which has no id yet), and
// picking one writes its `@thread:<handle> `; a query
// starting `thread:` lists threads only.
export function useMentionPicker(
  input: string,
  setInputValue: (value: string) => void,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  checkout: CheckoutRef,
  threadId: string | null,
) {
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [index, setIndex] = useState(0);

  // The caret, kept in state. A keystroke sets it in the same render as the
  // text (`syncCaret`, from the field's change handler), so typing costs one
  // render. Clicks, arrow keys and focus move it without changing the text;
  // those listeners set it too, and are a no-op when it hasn't moved. Not
  // on the native `input` event: that runs before React's own `onChange`,
  // and re-rendering there with the old text writes it back over the
  // keystroke, so typing is lost.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const sync = () => setCaret(el.selectionStart ?? 0);
    const events = ["select", "keyup", "click", "focus"] as const;
    for (const e of events) el.addEventListener(e, sync);
    return () => {
      for (const e of events) el.removeEventListener(e, sync);
    };
  });

  // Called from the field's change handler, next to setting the text, so
  // both land in one render.
  function syncCaret(value: string) {
    setCaret(textareaRef.current?.selectionStart ?? value.length);
  }

  // The `@query` being typed right before the caret, if any.
  const typed = mentionQueryAt(input, caret);
  const query = typed?.query ?? null;
  const tokenStart = typed?.start ?? -1;

  const [debounced, setDebounced] = useState(query ?? "");
  useEffect(() => {
    const id = setTimeout(() => setDebounced(query ?? ""), 80);
    return () => clearTimeout(id);
  }, [query]);

  const open = query !== null && dismissed !== tokenStart;
  const isThreadsOnly = isThreadQuery(debounced);
  const searchFiles = open && !isThreadsOnly;
  const search = useQuery({
    queryKey: qk.mentionFiles(checkout, debounced),
    queryFn: () =>
      host.request("composer.mentionable_files", {
        checkout,
        query: debounced,
      }),
    enabled: searchFiles,
    placeholderData: keepPreviousData,
    staleTime: 5_000,
  });
  const mentionable = useMentionThreads(threadId, checkout.projectId, open);
  const files: MentionOption[] = searchFiles
    ? (search.data?.files ?? []).map(({ path, isDir = false }) => ({
        kind: "file",
        path,
        isDir,
        icon: isDir ? undefined : fileIcon(path),
      }))
    : [];
  const threads: MentionOption[] = open
    ? threadsForQuery(debounced, mentionable).map((c) => ({
        kind: "thread",
        id: c.id,
        label: threadSourceLabel(c),
        isSide: c.mainThreadId !== undefined,
      }))
    : [];
  const matches = [...files, ...threads];
  const showPopover = open && matches.length > 0;
  const activeIndex = Math.min(index, matches.length - 1);

  // biome-ignore lint/correctness/useExhaustiveDependencies: query is a trigger-only dep — a new query starts the highlight at the top again
  useEffect(() => {
    setIndex(0);
  }, [query]);
  // A dismissal only holds for the `@` it was made at.
  useEffect(() => {
    if (query === null) setDismissed(null);
  }, [query]);

  function place(value: string, at: number) {
    setInputValue(value);
    setCaret(at);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(at, at);
    });
  }

  // Replaces the `@query` being typed with the picked file's or thread's
  // token.
  function accept(option: MentionOption) {
    if (tokenStart < 0) return;
    let mention: string;
    if (option.kind === "thread") {
      rememberThreadMention(option.id);
      mention = threadMentionText(option.id);
    } else {
      const path = option.isDir ? `${option.path}/` : option.path;
      rememberMention(path);
      mention = mentionToken(path);
    }
    const placed = placeMention(input, tokenStart, caret, mention);
    place(placed.text, placed.caret);
  }

  // Writes `mention` in at the caret (or the end), spaced off from the text
  // around it.
  function insertToken(mention: string) {
    const el = textareaRef.current;
    const current = el?.value ?? input;
    const at = el ? (el.selectionStart ?? current.length) : current.length;
    const head = current.slice(0, at);
    const pad = head && !/\s$/.test(head) ? " " : "";
    const token = `${pad}${mention} `;
    place(head + token + current.slice(at), at + token.length);
  }

  function insertPath(path: string) {
    rememberMention(path);
    insertToken(mentionToken(path));
  }

  function insertMention(mention: DropMention) {
    if (mention.kind === "file") {
      insertPath(mention.path);
    } else if (mention.kind === "thread") {
      rememberThreadMention(mention.threadId);
      insertToken(threadMentionText(mention.threadId));
    } else {
      rememberTabMention(mention.kind, mention.id, mention.title);
      insertToken(tabMentionText(mention.kind, mention.id));
    }
  }

  // The file tree's "Mention in thread".
  const insertRef = useRef(insertPath);
  useEffect(() => {
    insertRef.current = insertPath;
  });
  useEffect(() => onMentionRequest((path) => insertRef.current(path)), []);

  // A file-tree row dropped on the box.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes(MENTION_DRAG_TYPE)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      const path = e.dataTransfer?.getData(MENTION_DRAG_TYPE);
      if (!path) return;
      e.preventDefault();
      insertRef.current(path);
    };
    el.addEventListener("dragover", over);
    el.addEventListener("drop", drop);
    return () => {
      el.removeEventListener("dragover", over);
      el.removeEventListener("drop", drop);
    };
  });

  // Backspace right after a picked mention's token (a file's, a thread's, a
  // terminal's or a Browser tab's) takes the whole token out. True if it did (the key is handled).
  function backspace(): boolean {
    const el = textareaRef.current;
    if (!el || el.selectionStart !== el.selectionEnd) return false;
    const span = pickedMentionBefore(input, el.selectionStart);
    if (!span) return false;
    place(input.slice(0, span.start) + input.slice(span.end), span.start);
    return true;
  }

  // `ComposerView`'s `onInputKeyDown`: Backspace over a picked token. The
  // menu's own keys are the view's.
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (e.key !== "Backspace" || !backspace()) return false;
    e.preventDefault();
    return true;
  }

  const menu: ComposerMentions | null = showPopover
    ? {
        matches,
        activeIndex,
        onSelect: accept,
        onActiveIndexChange: setIndex,
        onDismiss: () => setDismissed(tokenStart),
      }
    : null;

  return { menu, syncCaret, onKeyDown, insertMention };
}
