import type { PermissionRequestPayload } from "@ai-leash/core/types";
import { PermissionPrompt as PermissionPromptView } from "@ai-leash/ui/thread";
import { permissionsForThread, planRequestFor, useAppStore } from "@/store";
import { focusComposerAfterAnswer } from "./focusComposerAfterAnswer";

// The permission prompt (`@ai-leash/ui/thread`) over every request waiting
// on `request`'s thread, its sub-agents' included. A plan approval its Plan
// tab answers isn't stepped through here.
export default function PermissionPrompt({
  request,
  onRespond,
  onAlwaysAllow,
}: {
  // The oldest request waiting on this thread (`useThreadPrompts`).
  request: PermissionRequestPayload;
  onRespond: (approved: boolean, requestId: string) => void;
  onAlwaysAllow: (requestId: string) => void;
}) {
  const threadId = request.ownerThreadId ?? request.threadId;
  const pending = useAppStore((s) => s.pendingPermissions);
  const planRequestId = useAppStore(
    (s) => planRequestFor(s, threadId)?.id ?? null,
  );
  const queue = permissionsForThread(pending, threadId).filter(
    (r) => r.id !== planRequestId,
  );
  return (
    <PermissionPromptView
      requests={queue.length > 0 ? queue : [request]}
      onRespond={onRespond}
      onAlwaysAllow={onAlwaysAllow}
      onAnswered={focusComposerAfterAnswer}
    />
  );
}
