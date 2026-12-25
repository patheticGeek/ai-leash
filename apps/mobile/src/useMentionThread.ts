import { rememberThreadMention, threadMentionText } from "@ai-leash/core/text";
import { useToast } from "@ai-leash/ui/primitives";
import { whyNot } from "./access";
import { mentionInDraft } from "./drafts";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import {
  nextProjectId,
  pickProject,
  prepareNewThread,
} from "./newThreadSettings";
import { replaceScreen, type useScreen } from "./useScreen";

/** On each computer, the message box that was on the screen last: a thread's, or
 * null for the next new one's. */
const lastBox = new Map<string, string | null>();

/** Which screen is open now. A sub-agent has no box, and a side thread is about
 * its own thread. */
export function rememberMessageBox(
  computerId: string,
  screen: ReturnType<typeof useScreen>,
) {
  if (screen === null || typeof screen !== "object") return;
  if ("newThread" in screen) lastBox.set(computerId, null);
  else if ("parentId" in screen && !screen.parentId) {
    lastBox.set(computerId, screen.threadId);
  }
}

/** Mentions a thread in the message box used last that isn't its own, as the
 * desktop does, and goes there, as it isn't on the screen here. With none it's a
 * new thread's, in the same project. Undefined where nothing can be written. */
export function useMentionThread(
  host: ThreadHost,
  current: ComputerLink,
): ((threadId: string) => void) | undefined {
  const showToast = useToast();
  const isKnown = current.features !== null;
  if (!isKnown || whyNot(current, "compose", "write")) return undefined;
  const canStart = whyNot(current, "new_thread", "start threads") === null;
  const isThere = (id: string) => current.threads.some((t) => t.id === id);
  const isProject = (id: string) => current.projects.some((p) => p.id === id);

  return (threadId) => {
    const last = lastBox.get(current.id);
    const { drafts } = host;
    rememberThreadMention(threadId);
    const mention = threadMentionText(threadId);
    if (last && last !== threadId && isThere(last)) {
      mentionInDraft({ drafts, of: { threadId: last } }, mention);
      replaceScreen({ threadId: last, parentId: null, sheet: null });
      return;
    }
    if (!canStart) {
      showToast({ body: "Open another thread to mention this one in" });
      return;
    }
    prepareNewThread(drafts, current.id);
    // The one that's being written stays where it is.
    const next = last === null ? nextProjectId(current.id) : undefined;
    const isKept = next === null || (next !== undefined && isProject(next));
    const thread = current.threads.find((t) => t.id === threadId);
    const projectId = isKept ? next : (thread?.projectId ?? null);
    pickProject(current.id, projectId);
    mentionInDraft({ drafts, of: { projectId } }, mention);
    replaceScreen({ newThread: { sheet: null } });
  };
}
