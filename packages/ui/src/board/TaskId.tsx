import { taskLabel, taskUrl } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { Link } from "@astryxdesign/core/Link";
import type { MouseEvent } from "react";
import { useUiHost } from "../host";

// What a task is called, which is also the only sign of its links: a link to
// its issue, or else its pull request. On a card it's the mouse's, like the
// card's buttons, and the menu has both links.
export function TaskId({ task }: { task: BoardTask }) {
  const { openExternal } = useUiHost();
  const url = taskUrl(task);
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
