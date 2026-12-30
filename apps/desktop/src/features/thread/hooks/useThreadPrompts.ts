import type { ElicitationAnswer } from "@ai-leash/core/types";
import {
  elicitationForThread,
  promptPermissionsForThread,
  useAppStore,
} from "../../../store";

// What a thread waits for the user to say: the oldest permission it (or a
// sub-agent of its) asks for, other than the plan its Plan tab answers, and the
// oldest form an agent wants filled in. Nothing can ask a new thread, which has
// no id yet, anything.
//
// `requestId` in the answers: which of several that wait (the one the prompt has
// stepped to).
export function useThreadPrompts(
  threadId: string | null,
  setError: (message: string | null) => void,
) {
  const permission = useAppStore((s) =>
    threadId ? (promptPermissionsForThread(s, threadId)[0] ?? null) : null,
  );
  const question = useAppStore((s) =>
    threadId ? elicitationForThread(s.pendingElicitations, threadId) : null,
  );
  const answerPermission = useAppStore((s) => s.answerPermission);
  const answerElicitation = useAppStore((s) => s.answerElicitation);
  const report = (e: unknown) => setError(String(e));
  return {
    permission,
    question,
    respondPermission: (isApproved: boolean, requestId: string) => {
      answerPermission(requestId, isApproved).catch(report);
    },
    alwaysAllow: (requestId: string) => {
      answerPermission(requestId, true, { isAlways: true }).catch(report);
    },
    respondQuestion: (answer: ElicitationAnswer, requestId: string) => {
      answerElicitation(requestId, answer).catch(report);
    },
  };
}
