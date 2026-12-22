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

import { SideNavItem } from "@astryxdesign/core/SideNav";
import { VStack } from "@astryxdesign/core/Stack";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { type ReactNode, type Ref, useImperativeHandle } from "react";
import { RowFrame } from "./RowFrame";
import type { RowAction } from "./rowActions";
import {
  type RowListHandle,
  type RowListSelection,
  type UseRowListReturn,
  useRowList,
} from "./useRowList";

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
}

function TreeLevel({
  nodes,
  level,
  list,
  expandedIds,
  selectedId,
  onActivate,
  menuLabel,
}: LevelProps) {
  return nodes.map((node, index) => {
    const branch = isBranch(node);
    const isExpanded = branch ? expandedIds.has(node.id) : undefined;
    const children = isExpanded && node.children ? node.children : [];
    return (
      <RowFrame
        key={node.id}
        rowId={node.id}
        menuLabel={node.menuLabel ?? menuLabel}
        actions={node.actions}
        hoverCard={node.hoverCard}
      >
        {({ actions, revealProps }) => (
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
            label={node.label}
            icon={
              node.icon ??
              (branch ? (isExpanded ? ChevronDown : ChevronRight) : undefined)
            }
            isSelected={node.id === selectedId}
            isDisabled={node.isDisabled}
            endContent={node.endContent}
            actions={actions}
            // The row folds through `expandedIds`, not by itself.
            collapsible={false}
            onClick={() => onActivate?.(node.id)}
          >
            {children.length > 0 ? (
              <TreeLevel
                nodes={children}
                level={level + 1}
                list={list}
                expandedIds={expandedIds}
                selectedId={selectedId}
                onActivate={onActivate}
                menuLabel={menuLabel}
              />
            ) : undefined}
          </SideNavItem>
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
    <VStack {...list.listProps} aria-label={label}>
      <TreeLevel
        nodes={nodes}
        level={1}
        list={list}
        expandedIds={expandedIds}
        selectedId={selectedId}
        onActivate={onActivate}
        menuLabel={menuLabel}
      />
    </VStack>
  );
}
