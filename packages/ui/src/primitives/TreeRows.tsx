// `RowList` for a tree (`tree` of `treeitem`s): the nav panel's projects →
// threads → sub-agents, the file tree, the running tree. One tab stop; ↑↓
// Home End PgUp PgDn, typeahead, Enter, Shift+F10 / the Menu key and Esc as in
// any list, plus → to expand a node or go to its first child and ← to
// collapse it or go to its parent. See docs/design-guide.md, "Lists and
// keyboard".
//
// The owner holds what's expanded (`expandedIds` + `onExpandedChange`), so it
// can remember it and load children lazily: a node with `hasChildren` and no
// `children` yet is a closed branch; expanding it asks for them, and until
// they come it shows none (pass a disabled "Loading…" child to say so).
// Clicking a row, or Enter, calls `onActivate`; a node that only folds (a
// project's header, a folder) toggles itself there.
//
// Rows are Astryx `SideNavItem`s nested the way the nav panel nests them,
// so a child row is indented one step and fills the row's full width. A
// branch with no icon of its own shows a chevron. `focusRow(id)` on the
// `ref` puts focus on a row, as in `RowList`.
//
// What the file tree and the running tree need on top:
// - `tone` tints a row's icon and name (a git change, an ignored file).
// - `field` puts a text field where the row's name is (a rename, a new
//   item's name). It sits over the row, beside its button and not in it, so
//   the row stays the tree item: its children keep their place, the tree's
//   keys leave the field alone, and focus comes back to the row when the
//   field goes.
// - `isDraggable` / `isDropTarget`: the row is an HTML drag source; the
//   branch a drag would drop into is outlined, its children included. The
//   owner handles the drag on a container around the tree, reading the row
//   from `rowIdAt(e.target)`.
// - `hasToggle`: a chevron at the end of a branch whose click opens it (a
//   running sub-agent), so a mouse can fold it. Not a tab stop: ← → do it.
// - `motion`: a row that comes or goes plays `usePresence`'s motion;
//   `onExited` says its exit is over and it can be dropped.

import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  sizeVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import {
  type AnimationEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useImperativeHandle,
} from "react";
import { RowFrame } from "./RowFrame";
import type { RowAction } from "./rowActions";
import { rowIdAt } from "./rowIdAt";
import { presenceXstyle } from "./usePresence";
import {
  type RowListHandle,
  type RowListSelection,
  type UseRowListReturn,
  useRowList,
} from "./useRowList";

export type TreeRowTone = "success" | "warning" | "error" | "disabled";

const styles = stylex.create({
  // The theme colours a row's text from these two tokens (at rest, and when
  // hovered or selected), so a tone re-points them. Custom properties reach
  // the nested rows too, so the tree keeps the theme's own values under
  // names of its own, and every row in it sets both: its tone's, or those.
  tree: {
    "--al-tree-text-secondary": colorVars["--color-text-secondary"],
    "--al-tree-text-primary": colorVars["--color-text-primary"],
  },
  plain: {
    "--color-text-secondary": "var(--al-tree-text-secondary)",
    "--color-text-primary": "var(--al-tree-text-primary)",
  },
  success: {
    "--color-text-secondary": colorVars["--color-text-success"],
    "--color-text-primary": colorVars["--color-text-success"],
  },
  warning: {
    "--color-text-secondary": colorVars["--color-text-warning"],
    "--color-text-primary": colorVars["--color-text-warning"],
  },
  error: {
    "--color-text-secondary": colorVars["--color-text-error"],
    "--color-text-primary": colorVars["--color-text-error"],
  },
  disabled: {
    "--color-text-secondary": colorVars["--color-text-disabled"],
    "--color-text-primary": colorVars["--color-text-disabled"],
  },
  // `SideNavItem` puts a row's children in a grid whose column grows to the
  // longest name in it; sized by the row instead, a long one is cut.
  nested: { contain: "inline-size" },
  // The branch a drag would drop into, with its children.
  dropTarget: {
    backgroundColor: colorVars["--color-background-muted"],
    outlineColor: colorVars["--color-border-emphasized"],
    outlineStyle: "solid",
    outlineWidth: "thin",
    outlineOffset: "-1px",
  },
  // Over the row, from where its name starts: `SideNavItem`'s own padding
  // and per-level indent (`--spacing-6`), its icon (1rem) and the gap.
  field: {
    position: "absolute",
    top: 0,
    insetInlineEnd: 0,
    alignItems: "center",
  },
  fieldSm: (depth: number) => ({
    height: sizeVars["--size-element-sm"],
    insetInlineStart: `calc(${spacingVars["--spacing-1"]} + ${depth} * ${spacingVars["--spacing-6"]} + 1rem + ${spacingVars["--spacing-2"]})`,
  }),
  fieldMd: (depth: number) => ({
    height: sizeVars["--size-element-md"],
    insetInlineStart: `calc(${spacingVars["--spacing-2"]} + ${depth} * ${spacingVars["--spacing-6"]} + 1rem + ${spacingVars["--spacing-2"]})`,
  }),
});

// StyleX's own type has no custom properties, hence the casts.
const plainText = styles.plain as StyleXStyles;
const toneXstyle = (tone: TreeRowTone | undefined) =>
  styles[tone ?? "plain"] as StyleXStyles;

export interface TreeRowNode {
  id: string;
  // The row's text, its accessible name and what typeahead matches.
  label: string;
  icon?: LucideIcon;
  // Passive content at the row's end: a status, an age, a count.
  endContent?: ReactNode;
  actions?: readonly RowAction[];
  // Names the row's menu and ⋯ ("Project options"); else the tree's.
  menuLabel?: string;
  hoverCard?: ReactNode;
  isDisabled?: boolean;
  // Its children, once known (an empty array is an empty folder).
  children?: readonly TreeRowNode[];
  // A branch whose children aren't loaded yet.
  hasChildren?: boolean;
  tone?: TreeRowTone;
  // A text field in place of the name; focus it as it mounts.
  field?: ReactNode;
  // A mouse-only chevron that folds the branch, for one whose click opens it.
  hasToggle?: boolean;
  isDraggable?: boolean;
  isDropTarget?: boolean;
  // The row is arriving or leaving; see `onExited`.
  motion?: "enter" | "exit";
}

export interface TreeRowsProps {
  // The tree's accessible name ("Projects", "Files").
  label: string;
  nodes: readonly TreeRowNode[];
  expandedIds: ReadonlySet<string>;
  onExpandedChange: (id: string, isExpanded: boolean) => void;
  selectedId?: string | null;
  // `current` (default) for navigation, `selected` for a picker.
  selection?: RowListSelection;
  onActivate?: (id: string) => void;
  menuLabel?: string;
  hasPaging?: boolean;
  // `sm` for a dense tree (files, what's running).
  size?: "sm" | "md";
  // A row's `motion: "exit"` has played.
  onExited?: (id: string) => void;
  ref?: Ref<RowListHandle>;
}

function isBranch(node: TreeRowNode): boolean {
  return node.children !== undefined || node.hasChildren === true;
}

// The rows on screen, in order: every node whose ancestors are all expanded.
function visibleIds(
  nodes: readonly TreeRowNode[],
  expandedIds: ReadonlySet<string>,
  into: string[] = [],
): string[] {
  for (const node of nodes) {
    into.push(node.id);
    if (node.children && expandedIds.has(node.id)) {
      visibleIds(node.children, expandedIds, into);
    }
  }
  return into;
}

interface LevelProps {
  nodes: readonly TreeRowNode[];
  level: number;
  list: UseRowListReturn;
  expandedIds: ReadonlySet<string>;
  selectedId: string | null | undefined;
  onActivate: ((id: string) => void) | undefined;
  menuLabel: string;
  onExpandedChange: (id: string, isExpanded: boolean) => void;
  size: "sm" | "md";
  onExited: ((id: string) => void) | undefined;
}

function TreeLevel({
  nodes,
  level,
  list,
  expandedIds,
  selectedId,
  onActivate,
  menuLabel,
  onExpandedChange,
  size,
  onExited,
}: LevelProps) {
  return nodes.map((node, index) => {
    const branch = isBranch(node);
    const isExpanded = branch ? expandedIds.has(node.id) : undefined;
    const children = isExpanded && node.children ? node.children : [];
    const icon =
      node.icon ??
      (branch ? (isExpanded ? ChevronDown : ChevronRight) : undefined);
    return (
      <RowFrame
        key={node.id}
        rowId={node.id}
        menuLabel={node.menuLabel ?? menuLabel}
        actions={node.actions}
        hoverCard={node.hoverCard}
        frameProps={
          node.motion === "exit"
            ? {
                onAnimationEnd: (e: AnimationEvent<HTMLElement>) => {
                  // Not a nested row's own exit, bubbling up.
                  if (rowIdAt(e.target) === node.id) onExited?.(node.id);
                },
              }
            : undefined
        }
      >
        {({ actions, revealProps }) => (
          <>
            <SideNavItem
              {...revealProps}
              {...list.getRowProps(node.id, {
                label: node.label,
                posInSet: index + 1,
                setSize: nodes.length,
                level,
                isExpanded,
                isDisabled: node.isDisabled,
                hasMenu: (node.actions?.length ?? 0) > 0,
              })}
              label={node.field ? "" : node.label}
              aria-label={node.field ? node.label : undefined}
              draggable={node.isDraggable && !node.field ? true : undefined}
              icon={
                icon && node.tone ? (
                  <Icon icon={icon} size="sm" color={node.tone} />
                ) : (
                  icon
                )
              }
              size={size}
              isSelected={node.id === selectedId}
              isDisabled={node.isDisabled}
              endContent={node.field ? undefined : node.endContent}
              // The buttons and their menu keep the theme's own colours.
              actions={
                (actions || (branch && node.hasToggle)) && !node.field ? (
                  <HStack as="span" vAlign="center" xstyle={plainText}>
                    {actions}
                    {branch && node.hasToggle && (
                      <HStack
                        as="span"
                        aria-hidden
                        // A click folds without taking focus from the row.
                        onMouseDown={(e: MouseEvent) => e.preventDefault()}
                      >
                        <IconButton
                          variant="ghost"
                          size="sm"
                          tabIndex={-1}
                          label={isExpanded ? "Collapse" : "Expand"}
                          icon={
                            <Icon
                              icon={isExpanded ? ChevronDown : ChevronRight}
                              size="sm"
                            />
                          }
                          onClick={() => onExpandedChange(node.id, !isExpanded)}
                        />
                      </HStack>
                    )}
                  </HStack>
                ) : undefined
              }
              // The row folds through `expandedIds`, not by itself.
              collapsible={false}
              onClick={() => onActivate?.(node.id)}
              xstyle={[
                toneXstyle(node.tone),
                node.isDropTarget && styles.dropTarget,
                node.motion && presenceXstyle(node.motion === "exit"),
              ]}
            >
              {children.length > 0 ? (
                <VStack xstyle={styles.nested}>
                  <TreeLevel
                    nodes={children}
                    level={level + 1}
                    list={list}
                    expandedIds={expandedIds}
                    selectedId={selectedId}
                    onActivate={onActivate}
                    menuLabel={menuLabel}
                    onExpandedChange={onExpandedChange}
                    size={size}
                    onExited={onExited}
                  />
                </VStack>
              ) : undefined}
            </SideNavItem>
            {node.field && (
              <HStack
                xstyle={[
                  styles.field,
                  size === "sm"
                    ? styles.fieldSm(level - 1)
                    : styles.fieldMd(level - 1),
                ]}
              >
                {node.field}
              </HStack>
            )}
          </>
        )}
      </RowFrame>
    );
  });
}

export function TreeRows({
  label,
  nodes,
  expandedIds,
  onExpandedChange,
  selectedId,
  selection = "current",
  onActivate,
  menuLabel = "Options",
  hasPaging = true,
  size = "md",
  onExited,
  ref,
}: TreeRowsProps) {
  const list = useRowList({
    ids: visibleIds(nodes, expandedIds),
    selectedId,
    selection,
    onActivate,
    hasPaging,
    onExpandedChange,
    role: "tree",
  });
  useImperativeHandle(ref, () => ({ focusRow: list.focusRow }), [
    list.focusRow,
  ]);
  return (
    <VStack
      {...list.listProps}
      aria-label={label}
      xstyle={styles.tree as StyleXStyles}
    >
      <TreeLevel
        nodes={nodes}
        level={1}
        list={list}
        expandedIds={expandedIds}
        selectedId={selectedId}
        onActivate={onActivate}
        menuLabel={menuLabel}
        onExpandedChange={onExpandedChange}
        size={size}
        onExited={onExited}
      />
    </VStack>
  );
}
