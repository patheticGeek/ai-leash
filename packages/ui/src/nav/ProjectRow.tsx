// A project's group header in the nav panel, with its rows under it. The
// header is the project's board: named after the project, it opens the board
// view (the Board and Project thread tabs), is selected while that's the
// active thread, shows the project thread's working status (never a reply
// age: the board isn't a thread to catch up on) and, once that thread exists,
// drags it onto a composer. Its ⋯ menu and hover card are the header's alone,
// so pointing at or right-clicking one of the group's threads doesn't bring
// them up.
//
// Folding: the row's icon gives way to a chevron (right when folded, down
// when open) while the pointer is over the row or it has keyboard focus, in
// the same box, so nothing shifts. The row is a button, so the chevron can't
// be one (a button in a button is invalid): like a tab's ×, it's a
// button-role element in the icon slot with its own name and tooltip and no
// tab stop. The keyboard's way is the tree's → and ←.
//
// On the icon rail the row is the project's folder, and its rows are the
// flyout it opens; the caller puts a Board row (`BoardRow`) first in them.
// Folding, the menu and the hover card don't apply there.
//
// An app wraps it in a container that adds the live props (`activity`,
// `iconSrc`…), as `ThreadRow`.

import { hasThreadStatus, type ThreadActivity } from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import { HStack } from "@astryxdesign/core/Stack";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { AtSign, ChevronDown, ChevronRight, FolderMinus } from "lucide-react";
import {
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { RowFrame, type RowFrameProps } from "../primitives/RowFrame";
import type { RowAction } from "../primitives/rowActions";
import { rowPropsFor } from "../primitives/useRowList";
import { projectRowId } from "./navRows";
import { projectIcon } from "./projectIcon";
import type { NavRowPosition } from "./ThreadRow";
import { ThreadStatus } from "./ThreadStatus";

export interface ProjectRowProps extends NavRowPosition {
  path: string;
  name: string;
  // The project thread's id, once it exists.
  threadId?: string;
  isOnRail: boolean;
  // Its board is what's open.
  isSelected: boolean;
  isExpanded: boolean;
  onExpandedChange: (path: string, isExpanded: boolean) => void;
  onOpen: (path: string) => void;
  onMention: (threadId: string) => void;
  onRemove: (path: string) => void;
  children: ReactNode;

  // What the app knows live, which its container for the row adds.
  activity?: ThreadActivity;
  // The project's own icon, instead of a folder.
  iconSrc?: string | null;
  hoverCard?: ReactNode;
  dragProps?: RowFrameProps["frameProps"];
}

// The chevron in the row's icon slot.
function FoldToggle({
  isExpanded,
  onToggle,
}: {
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const label = isExpanded ? "Collapse project" : "Expand project";
  return (
    <>
      <HStack
        as="span"
        ref={ref}
        role="button"
        tabIndex={-1}
        aria-label={label}
        align="center"
        // No drag, no press feedback, no focus move off the row.
        onPointerDown={(e: PointerEvent) => {
          if (e.button === 0) e.stopPropagation();
        }}
        onMouseDown={(e: MouseEvent) => {
          if (e.button === 0) e.preventDefault();
        }}
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <Icon
          icon={isExpanded ? ChevronDown : ChevronRight}
          size="sm"
          color="secondary"
        />
      </HStack>
      <Tooltip anchorRef={ref} content={label} />
    </>
  );
}

export function ProjectRow({
  path,
  name,
  threadId,
  isOnRail,
  isSelected,
  isExpanded,
  onExpandedChange,
  onOpen,
  onMention,
  onRemove,
  posInSet,
  setSize,
  level,
  children,
  activity,
  iconSrc,
  hoverCard,
  dragProps,
}: ProjectRowProps) {
  // Keyboard focus only: a click also focuses the row, and that shouldn't
  // leave its chevron showing once the pointer moves off.
  const [isKeyboardFocused, setIsKeyboardFocused] = useState(false);
  const id = projectRowId(path);
  const icon = projectIcon(iconSrc, name);
  const position = { label: name, posInSet, setSize, level };
  if (isOnRail) {
    return (
      <SideNavItem
        // The button opens a flyout, and says so itself.
        {...rowPropsFor(id, position, {
          role: "toolbar",
          selection: "none",
          isSelected: false,
        })}
        label={name}
        icon={icon}
        collapsible={false}
      >
        {children}
      </SideNavItem>
    );
  }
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
  actions.push({
    id: "remove",
    label: "Remove project",
    icon: FolderMinus,
    isDestructive: true,
    isSeparated: actions.length > 0,
    onSelect: () => onRemove(path),
  });
  return (
    <RowFrame
      rowId={id}
      menuLabel="Project options"
      actions={actions}
      hoverCard={hoverCard}
      isHoverCardFixedWidth
    >
      {({ actions: buttons, isHovered, revealProps }) => (
        <SideNavItem
          {...revealProps}
          {...rowPropsFor(
            id,
            { ...position, isExpanded, hasMenu: true },
            { role: "tree", selection: "current", isSelected },
          )}
          // On the header alone, not the frame, which holds the threads' own
          // drag sources too.
          {...dragProps}
          onFocus={(e: FocusEvent<HTMLElement>) => {
            revealProps.onFocus();
            setIsKeyboardFocused(e.currentTarget.matches(":focus-visible"));
          }}
          onBlur={() => {
            revealProps.onBlur();
            setIsKeyboardFocused(false);
          }}
          label={name}
          icon={
            isHovered || isKeyboardFocused ? (
              <FoldToggle
                isExpanded={isExpanded}
                onToggle={() => onExpandedChange(path, !isExpanded)}
              />
            ) : (
              icon
            )
          }
          isSelected={isSelected}
          // With children, the default still adds a separate chevron toggle.
          collapsible={false}
          onClick={() => onOpen(path)}
          endContent={
            hasThreadStatus(activity) ? (
              <ThreadStatus activity={activity} />
            ) : undefined
          }
          actions={buttons}
        >
          {isExpanded && children}
        </SideNavItem>
      )}
    </RowFrame>
  );
}
