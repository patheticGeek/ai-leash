import { useBoard } from "../../../data/board";
import { useConversation } from "../../../data/conversations";

// The board task `sessionId` is the chat of, if it's one — what
// `TaskLinkBanner` reads `startedByProject` from.
export function useConversationTask(sessionId: string | null) {
  const conversation = useConversation(sessionId);
  const board = useBoard(
    conversation?.projectRoot ?? "",
    false,
    !!conversation?.taskId,
  );
  return conversation?.taskId
    ? board?.tasks.find((t) => t.id === conversation.taskId)
    : undefined;
}
