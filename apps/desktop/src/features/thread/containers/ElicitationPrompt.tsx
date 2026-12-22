import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
} from "@ai-leash/core/types";
import { ElicitationPrompt as ElicitationPromptView } from "@ai-leash/ui/thread";
import { elicitationsForThread, useAppStore } from "@/store";
import { focusComposerAfterAnswer } from "./focusComposerAfterAnswer";

// The agent's question (`@ai-leash/ui/thread`) over every form open for
// `request`'s thread.
export default function ElicitationPrompt({
  request,
  onRespond,
}: {
  // The oldest form open for this thread (`useThreadElicitation`).
  request: ElicitationRequestPayload;
  onRespond: (answer: ElicitationAnswer, requestId: string) => void;
}) {
  const pending = useAppStore((s) => s.pendingElicitations);
  const queue = elicitationsForThread(pending, request.threadId);
  return (
    <ElicitationPromptView
      requests={queue.length > 0 ? queue : [request]}
      onRespond={onRespond}
      onAnswered={focusComposerAfterAnswer}
    />
  );
}
