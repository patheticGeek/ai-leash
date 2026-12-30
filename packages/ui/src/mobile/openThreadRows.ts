import { threadsOf } from "@ai-leash/core/board";
import type { BoardTask } from "@ai-leash/core/types";
import { MessageSquare } from "lucide-react";
import { threadName } from "../board/cards";

/** A task's threads in its menu: by name, once there are several. */
export const openThreadRows = (
  task: BoardTask,
  onOpenThread: (threadId: string) => void,
) =>
  threadsOf(task).map((thread, _, { length }) => ({
    id: `thread ${thread.id}`,
    label: length > 1 ? `Open “${threadName(thread)}”` : "Open thread",
    icon: MessageSquare,
    run: () => onOpenThread(thread.id),
  }));
