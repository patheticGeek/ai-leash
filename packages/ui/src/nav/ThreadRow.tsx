// One thread in the nav panel. Its actions are one list, in the ⋯ shown on
// hover or focus, on right-click and on Shift+F10 (`RowFrame`), never a tab
// stop of their own; the whole row drags the thread onto a composer
// (`dragProps`), for which "Mention in thread" is the keyboard's way.
//
// In the flat layout (`hasProjectLine`) the row adds a second line, project ·
// branch, since no project group header says which project it's from.
// `SideNavItem` takes a string label only, so that row is Astryx's two-line
// `Item` instead. A Done row (`isDone`, the Done group) is the same row with
// "Mark as not done" in its menu, and stays one line in the muted tone so it
// reads quieter than open threads.
//
// Memoized: an app wraps it in a container that adds the live props
// (`activity`, `branchName`…), and passes that to `NavPanel` as
// `ThreadRowComponent`, so a nav panel re-render (a title or the order
// changing) re-renders only the rows whose thread changed. Everything
// `NavPanel` passes is therefore a primitive or stable.

import { threadTitle } from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import { hasThreadStatus, type ThreadActivity } from "@ai-leash/core/workspace";
import { Item } from "@astryxdesign/core/Item";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import { HStack, Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  AtSign,
  BrushCleaning,
  Check,
  ListChecks,
  Trash2,
  Undo2,
} from "lucide-react";
import { memo, type ReactNode } from "react";
import {
  RowFrame,
  type RowFrameProps,
  type RowFrameSlots,
} from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { rowPropsFor } from "../primitives/useRowList";
import { ThreadAttention, ThreadStatus } from "./ThreadStatus";
import { titleTone, toneStyles } from "./tones";

const styles = stylex.create({
  // Takes the line's spare width, so the status after it sits at the row's
  // right edge however short the title is.
  flatTitle: { minWidth: 0, flexShrink: 1, flexGrow: 1 },
  // Holds the title line's room for the ⋯ while it shows. The ⋯ itself can't
  // sit in the title line (that's inside the row's own element), so it's laid
  // over the row's end from outside the Item (`flatActions`), out of the
  // flow, and the second line keeps the row's full width. The slot is the
  // whole ⋯ button, so its hit area never covers the status before it.
  flatActionsSlot: { width: sizeVars["--size-element-sm"], flexShrink: 0 },
  flatActions: {
    position: "absolute",
    insetInlineEnd: `calc(${spacingVars["--spacing-1"]} + ${spacingVars["--spacing-0-5"]})`,
    // On the title line's centre: the ⋯ slot has no height of its own and
    // centres the ⋯ on itself.
    insetBlockStart: `calc(${spacingVars["--spacing-1"]} + 1lh / 2)`,
  },
  // Second line: the project truncates first; the branch keeps its place on
  // the right (capped so a very long one can't push the project out).
  projectName: { minWidth: 0, flexShrink: 1 },
  branchName: { flexShrink: 0, maxWidth: "60%" },
});

// Where a row sits in its list or tree. With a `level` it's a tree's row.
export interface NavRowPosition {
  posInSet: number;
  setSize: number;
  level?: number;
}

export interface ThreadRowProps extends NavRowPosition {
  thread: Thread;
  projectName: string;
  // The flat layout's second line, project · branch.
  hasProjectLine?: boolean;
  isSelected: boolean;
  isDone?: boolean;
  onOpen: (id: string) => void;
  onDelete: (thread: Thread) => void;
  onDoneChange: (id: string, isDone: boolean) => void;
  onMention: (id: string) => void;
  // Picks the tasks it works on. Left out: there's no board to pick from.
  onLinkTasks?: (thread: Thread) => void;
  // Has its agent clean up, if it left something.
  onCleanup?: (thread: Thread) => void;
  // The app's own additions to the menu, before Delete.
  moreActions?: (thread: Thread) => readonly RowAction[];

  // What the app knows live, which its container for the row adds.
  activity?: ThreadActivity;
  branchName?: string | null;
  hoverCard?: ReactNode;
  // The row was pressed, ahead of the click: a chance to start loading.
  onPress?: (id: string) => void;
  // Makes the row a drag source (`draggable`, `onDragStart`, `onDragEnd`).
  dragProps?: RowFrameProps["frameProps"];
}

export const ThreadRow = memo(function ThreadRow({
  thread,
  projectName,
  hasProjectLine = false,
  isSelected,
  isDone = false,
  posInSet,
  setSize,
  level,
  onOpen,
  onDelete,
  onDoneChange,
  onMention,
  onLinkTasks,
  onCleanup,
  moreActions,
  activity,
  branchName,
  hoverCard,
  onPress,
  dragProps,
}: ThreadRowProps) {
  const title = threadTitle(thread);
  const actions: RowAction[] = [
    {
      id: "done",
      label: isDone ? "Mark as not done" : "Mark as done",
      icon: isDone ? Undo2 : Check,
      onSelect: () => onDoneChange(thread.id, !isDone),
    },
    // Not on the open thread: a thread can't mention itself.
    ...(isSelected
      ? []
      : [
          {
            id: "mention",
            label: "Mention in thread",
            icon: AtSign,
            onSelect: () => onMention(thread.id),
          },
        ]),
    ...(onLinkTasks && thread.projectId !== undefined
      ? [
          {
            id: "linked-tasks",
            label: "Linked tasks…",
            icon: ListChecks,
            onSelect: () => onLinkTasks(thread),
          },
        ]
      : []),
    ...(onCleanup && thread.needsCleanup
      ? [
          {
            id: "cleanup",
            label: "Cleanup…",
            icon: BrushCleaning,
            onSelect: () => onCleanup(thread),
          },
        ]
      : []),
    ...(moreActions?.(thread) ?? []),
    {
      id: "delete",
      label: "Delete thread",
      icon: Trash2,
      isDestructive: true,
      isSeparated: true,
      onSelect: () => onDelete(thread),
    },
  ];
  const rowProps = rowPropsFor(
    thread.id,
    { label: title, posInSet, setSize, level, hasMenu: true },
    {
      role: level === undefined ? "listbox" : "tree",
      selection: "current",
      isSelected,
    },
  );
  const attention = activity?.attention;
  const status = (
    <ThreadStatus activity={activity} lastReplyAt={thread.lastReplyAt} />
  );

  const oneLine = ({ actions: buttons, revealProps }: RowFrameSlots) => (
    <SideNavItem
      {...revealProps}
      {...rowProps}
      label={title}
      icon={
        attention ? (
          <ThreadAttention
            kind={attention}
            isInIndent={level !== undefined && level > 1}
          />
        ) : undefined
      }
      isSelected={isSelected}
      onClick={() => onOpen(thread.id)}
      onPointerDown={() => onPress?.(thread.id)}
      endContent={
        hasThreadStatus(activity, thread.lastReplyAt) ? status : undefined
      }
      actions={buttons}
      // Done rows recede to the muted tone.
      xstyle={titleTone(isDone)}
    />
  );

  const twoLines = ({
    actions: buttons,
    isRevealed,
    revealProps,
  }: RowFrameSlots) => (
    // The marker the label's hover colour looks for, over the row and its ⋯
    // (which is outside the Item, so the Item can't be it).
    <Stack xstyle={stylex.defaultMarker()}>
      <Item
        {...revealProps}
        {...rowProps}
        // Styled like a grouped thread row (the theme's side-nav-item
        // settings don't reach Item, and an `item` theme change would hit
        // every menu and list): 14px weight-500 label; the description a
        // step smaller, muted: project on the left, branch on the right. The
        // status and ⋯ sit on the title line, so only the title truncates
        // for them and the second line keeps the full width.
        label={
          <HStack gap={1.5} vAlign="center">
            {attention && <ThreadAttention kind={attention} />}
            <Text
              weight="medium"
              maxLines={1}
              hasTruncateTooltip={false}
              xstyle={[
                toneStyles.rowLabel,
                styles.flatTitle,
                isSelected && toneStyles.rowLabelOn,
              ]}
            >
              {title}
            </Text>
            {status}
            {isRevealed && (
              <HStack as="span" xstyle={styles.flatActionsSlot}>
                {null}
              </HStack>
            )}
          </HStack>
        }
        description={
          <HStack gap={2} hAlign="between" vAlign="center">
            <Text
              type="supporting"
              size="sm"
              color="secondary"
              maxLines={1}
              hasTruncateTooltip={false}
              xstyle={[styles.projectName, toneStyles.muted]}
            >
              {projectName}
            </Text>
            {branchName && (
              <Text
                type="supporting"
                size="sm"
                color="secondary"
                maxLines={1}
                hasTruncateTooltip={false}
                xstyle={[styles.branchName, toneStyles.muted]}
              >
                {branchName}
              </Text>
            )}
          </HStack>
        }
        isSelected={isSelected}
        onClick={() => onOpen(thread.id)}
        onPointerDown={() => onPress?.(thread.id)}
        xstyle={rowFocusStyles.ring}
      />
      {/* Outside the Item (no end slot, so no gap before one), over the
          title line's reserved slot. */}
      <HStack as="span" xstyle={styles.flatActions}>
        {buttons}
      </HStack>
    </Stack>
  );

  return (
    <RowFrame
      rowId={thread.id}
      menuLabel="Thread options"
      actions={actions}
      hoverCard={hoverCard}
      isHoverCardFixedWidth
      frameProps={dragProps}
    >
      {hasProjectLine && !isDone ? twoLines : oneLine}
    </RowFrame>
  );
});
