import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { Link } from "@astryxdesign/core/Link";
import type { MouseEvent } from "react";
import { useUiHost } from "../host";

// What a task is called: a link to its issue, if it has one. On a card it's the
// mouse's, like the card's buttons, and the menu has it too.
export function TaskId({ task }: { task: BoardTask }) {
  const { openExternal } = useUiHost();
  const url = task.issueUrl;
  if (!url) return taskLabel(task);
  return (
    <Link
      type="inherit"
      color="secondary"
      href={url}
      hasUnderline
      tabIndex={-1}
      // The card is what's dragged, not the link.
      draggable={false}
      onClick={(e: MouseEvent) => {
        e.preventDefault();
        openExternal(url);
      }}
    >
      {taskLabel(task)}
    </Link>
  );
}
