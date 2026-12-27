import type { BoardColumn } from "@ai-leash/core/board";
import {
  Archive,
  CircleCheck,
  ClipboardCheck,
  Inbox,
  type LucideIcon,
  RefreshCw,
} from "lucide-react";

// What a column is for, and what it shows without a card.
export const COLUMN_META: Record<
  BoardColumn,
  { tooltip: string; emptyTitle: string; emptyIcon: LucideIcon }
> = {
  backlog: {
    tooltip: "Ideas and tasks not planned yet.",
    emptyTitle: "Backlog is empty",
    emptyIcon: Archive,
  },
  todo: {
    tooltip: "Planned tasks, ready to start.",
    emptyTitle: "Nothing to do",
    emptyIcon: Inbox,
  },
  in_progress: {
    tooltip: "Tasks whose thread is working or waiting on you.",
    emptyTitle: "Nothing in progress",
    emptyIcon: RefreshCw,
  },
  review: {
    tooltip: "Finished by the agent, waiting for your review.",
    emptyTitle: "Nothing in review",
    emptyIcon: ClipboardCheck,
  },
  done: {
    tooltip: "Finished tasks. Ones older than 30 days load on demand.",
    emptyTitle: "Nothing done yet",
    emptyIcon: CircleCheck,
  },
};
