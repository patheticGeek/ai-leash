import { rememberThreadMention, threadMentionText } from "@ai-leash/core/text";
import { useToast } from "@ai-leash/ui/primitives";
import { whyNot } from "./access";
import { mentionInDraft } from "./drafts";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import {
  changeNewThread,
  newThreadDraft,
  nextProjectId,
  prepareNewThread,
} from "./newThreadSettings";
import type { ComputerLists } from "./useLists";
import { replaceScreen, type useScreen } from "./useScreen";

/** On each computer, the message box that was on the screen last: a thread's, or
 * null for the next new one's. */
const lastBox = new Map<string, string | null>();

/** Which screen is open now. A sub-agent has no box, and a side thread is about
 * its own thread: neither counts. */
export function rememberMessageBox(
  computerId: string,
  screen: ReturnType<typeof useScreen>,
  { threads }: ComputerLists["all"],
) {
  if (screen === null || typeof screen !== "object") return;
  if ("newThread" in screen) lastBox.set(computerId, null);
  else if ("parentId" in screen && !screen.parentId) {
    const thread = threads.find((t) => t.id === screen.threadId);
    // Told of once more when the computer tells of it.
    if (thread && thread.mainThreadId === undefined) {
      lastBox.set(computerId, screen.threadId);
    }
  }
}

/** Mentions a thread in the message box used last that isn't its own, as the
 * desktop does, and goes there, as it isn't on the screen here. With none it's a
 * new thread's, in the same project. Undefined where nothing can be written. */
export function useMentionThread(
  { drafts }: ComputerHost,
  current: ComputerLink,
  { all }: ComputerLists,
): ((threadId: string) => void) | undefined {
  const showToast = useToast();
  const isKnown = current.methods !== null;
  if (!isKnown || whyNot(current, "threads.send", "write")) return undefined;
  const canStart = whyNot(current, "threads.start", "start threads") === null;
  const isThere = (id: string) => all.threads.some((t) => t.id === id);
  const isProject = (id: string) => all.projects.some((p) => p.id === id);

  return (threadId) => {
    const last = lastBox.get(current.id);
    rememberThreadMention(threadId);
    const mention = threadMentionText(threadId);
    if (last && last !== threadId && isThere(last)) {
      mentionInDraft(drafts, { threadId: last }, mention);
      replaceScreen({ threadId: last, parentId: null, sheet: null });
      return;
    }
    if (!canStart) {
      showToast({ body: "Open another thread to mention this one in" });
      return;
    }
    prepareNewThread(current.id, drafts);
    // The one that's being written stays where it is.
    const next = last === null ? nextProjectId(current.id) : undefined;
    const isKept = next === null || (next !== undefined && isProject(next));
    const thread = all.threads.find((t) => t.id === threadId);
    const projectId = isKept ? next : (thread?.projectId ?? null);
    // A checkout is one project's.
    if (projectId !== nextProjectId(current.id)) {
      changeNewThread(current.id, { projectId, checkout: { kind: "main" } });
    } else changeNewThread(current.id, { projectId });
    mentionInDraft(drafts, newThreadDraft(projectId), mention);
    replaceScreen({ newThread: { sheet: null } });
  };
}
