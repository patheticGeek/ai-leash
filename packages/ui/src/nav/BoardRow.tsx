// A row that opens a project's board view (the Board and Project thread
// tabs): Board, first in a project's flyout on the icon rail, or (in the flat
// layout) a row of the Projects section named after its project. Expanded and
// grouped, the project's own row does this instead (`ProjectRow`). The view is
// the project's thread (`threadId`, once that exists), so the row shows that
// thread's working status. No task counts: they competed with the thread
// rows' status for attention; the board itself shows them. Once the project
// thread exists the row drags it onto a composer, and has "Mention in thread"
// for the keyboard.
//
// Memoized, with the live props added by the app's container, as `ThreadRow`.

import { hasThreadStatus, type ThreadActivity } from "@ai-leash/core/workspace";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import { AtSign, FolderMinus, LayoutDashboard } from "lucide-react";
import { memo, type ReactNode } from "react";
import { RowFrame, type RowFrameProps } from "../primitives/RowFrame";
import type { RowAction } from "../primitives/rowActions";
import { type RowListRole, rowPropsFor } from "../primitives/useRowList";
import { boardRowId } from "./navRows";
import { projectIcon } from "./projectIcon";
import type { NavRowPosition } from "./ThreadRow";
import { ThreadStatus } from "./ThreadStatus";

export interface BoardRowProps extends NavRowPosition {
  projectPath: string;
  projectName: string;
  // The project thread's id, once it exists.
  threadId?: string;
  // Stands for the whole project (the flat layout, and its icon rail): named
  // after it, with its icon, its hover card and "Remove project".
  isWholeProject?: boolean;
  isSelected: boolean;
  // `toolbar` on the icon rail; else a list's or (with a `level`) a tree's.
  isOnRail?: boolean;
  onOpen: (projectPath: string) => void;
  onMention: (threadId: string) => void;
  onRemove: (projectPath: string) => void;

  // What the app knows live, which its container for the row adds.
  activity?: ThreadActivity;
  // For a whole project's row: its own icon, instead of a folder.
  iconSrc?: string | null;
  hoverCard?: ReactNode;
  dragProps?: RowFrameProps["frameProps"];
}

export const BoardRow = memo(function BoardRow({
  projectPath,
  projectName,
  threadId,
  isWholeProject = false,
  isSelected,
  isOnRail = false,
  posInSet,
  setSize,
  level,
  onOpen,
  onMention,
  onRemove,
  activity,
  iconSrc,
  hoverCard,
  dragProps,
}: BoardRowProps) {
  const label = isWholeProject ? projectName : "Board";
  const actions: RowAction[] = [];
  // Not on the open project: its thread can't mention itself.
  if (threadId !== undefined && !isSelected) {
    actions.push({
      id: "mention",
      label: "Mention in thread",
      icon: AtSign,
      onSelect: () => onMention(threadId),
    });
  }
  if (isWholeProject) {
    actions.push({
      id: "remove",
      label: "Remove project",
      icon: FolderMinus,
      isDestructive: true,
      isSeparated: true,
      onSelect: () => onRemove(projectPath),
    });
  }
  const id = boardRowId(projectPath);
  const role: RowListRole = isOnRail
    ? "toolbar"
    : level === undefined
      ? "listbox"
      : "tree";
  return (
    <RowFrame
      rowId={id}
      menuLabel={isWholeProject ? "Project options" : "Board options"}
      actions={actions}
      hoverCard={hoverCard}
      isHoverCardFixedWidth
      frameProps={dragProps}
    >
      {({ actions: buttons, revealProps }) => (
        <SideNavItem
          {...revealProps}
          {...rowPropsFor(
            id,
            { label, posInSet, setSize, level, hasMenu: actions.length > 0 },
            { role, selection: "current", isSelected },
          )}
          label={label}
          icon={
            isWholeProject ? projectIcon(iconSrc, projectName) : LayoutDashboard
          }
          isSelected={isSelected}
          onClick={() => onOpen(projectPath)}
          endContent={
            hasThreadStatus(activity) ? (
              <ThreadStatus activity={activity} />
            ) : undefined
          }
          actions={buttons}
        />
      )}
    </RowFrame>
  );
});
