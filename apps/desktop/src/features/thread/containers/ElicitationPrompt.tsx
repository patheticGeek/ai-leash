import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
} from "@ai-leash/core/types";
import { ElicitationPrompt as ElicitationPromptView } from "@ai-leash/ui/thread";
import { elicitationsForThread, useAppStore } from "@/store";
import { focusComposerAfterAnswer } from "./focusComposerAfterAnswer";

// The agent's question (`@ai-leash/ui/thread`) over every form open
// on `request`'s thread, its sub-agents' included.
export default function ElicitationPrompt({
  request,
  onRespond,
}: {
  // The first form this thread waits on (`useThreadElicitation`).
  request: ElicitationRequestPayload;
  onRespond: (answer: ElicitationAnswer, requestId: string) => void;
}) {
  const pending = useAppStore((s) => s.pendingElicitations);
  // The thread this renders for: a sub-agent's request shows in its owner's.
  const threadId = request.ownerThreadId ?? request.threadId;
  const queue = elicitationsForThread(pending, threadId);
  return (
    <ElicitationPromptView
      requests={queue.length > 0 ? queue : [request]}
      onRespond={onRespond}
      onAnswered={focusComposerAfterAnswer}
    />
  );
}
