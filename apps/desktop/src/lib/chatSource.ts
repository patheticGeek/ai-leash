// How the app names another chat where it points at one: the sender of a
// message from another chat (`FromChat`), a referenced chat's chip
// (`ChatRefChip`) and the `@` picker's chat rows. Pure, so the hook
// (`useChatSource`) and the picker share it.

import { taskLabel } from "./taskLabel";
import type { ConversationSummary } from "./tauriApi";

// The project chat, a task by number and title ("Task 42 · Fix login"), or
// a chat by title.
export function chatSourceLabel(
  conversation: Pick<ConversationSummary, "role" | "taskNumber" | "title">,
): string {
  if (conversation.role === "project") return "Project chat";
  if (conversation.taskNumber != null) {
    const title = conversation.title || undefined;
    const number = taskLabel(conversation.taskNumber);
    return title ? `${number} · ${title}` : number;
  }
  return conversation.title || "Untitled chat";
}

// A project's name as the sidebar shows it (the recent project's name, else
// the folder's), or "No project" for a chat without one.
export function projectName(
  root: string | null,
  recentProjects: readonly { path: string; name: string }[],
): string {
  if (root === null) return "No project";
  return (
    recentProjects.find((p) => p.path === root)?.name ??
    root.split(/[\\/]/).filter(Boolean).pop() ??
    root
  );
}
