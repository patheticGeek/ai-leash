import type { ThreadAttentionKind } from "@ai-leash/core/workspace";
import {
  type AppStore,
  elicitationForThread,
  permissionForThread,
  useAppStore,
} from "../store";

// What a thread waits for the user to do, if anything; an approval first.
// Any thread by its id, a side thread too: requests are kept under the id of
// the thread that asked, whether or not it's in the nav panel, and a
// sub-agent's counts for the thread it works for.
export function threadAttention(
  s: Pick<AppStore, "pendingPermissions" | "pendingElicitations">,
  threadId: string | null | undefined,
): ThreadAttentionKind | null {
  if (!threadId) return null;
  if (permissionForThread(s.pendingPermissions, threadId)) return "approval";
  if (elicitationForThread(s.pendingElicitations, threadId)) return "question";
  return null;
}

// What the first of several threads waits for, an approval before a question.
export function anyThreadAttention(
  s: Parameters<typeof threadAttention>[0],
  threadIds: readonly (string | null)[],
): ThreadAttentionKind | null {
  const waiting = threadIds.map((id) => threadAttention(s, id));
  return waiting.includes("approval")
    ? "approval"
    : waiting.includes("question")
      ? "question"
      : null;
}

// The nav panel's rows and the tab strips both read this, so they never
// disagree about which thread is waiting.
export function useThreadAttention(
  threadId: string | null | undefined,
): ThreadAttentionKind | null {
  return useAppStore((s) => threadAttention(s, threadId));
}
