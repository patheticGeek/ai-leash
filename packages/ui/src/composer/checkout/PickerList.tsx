import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { useContainerReveal } from "@astryxdesign/core/hooks";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { HStack, Stack, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  colorVars,
  focusVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Check, Plus, Search, Trash2 } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  RowFrame,
  type RowProps,
  type RowRevealProps,
  rowFocusStyles,
  useRowList,
} from "../../primitives";
import DeleteConfirm from "./DeleteConfirm";

const HOVER = colorVars["--color-overlay-hover"];

const styles = stylex.create({
  list: { maxHeight: "20rem" },
  // The highlight is one row's, the pointer's or the keyboard's, whichever
  // moved last; `isSelected` (Item's own fill) is the checked-out row, which
  // its check marks. So the fill goes to the highlighted row instead.
  row: {
    // The list clips at its edges: the ring sits inside the row.
    outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})`,
    backgroundColor: "transparent",
  },
  highlighted: {
    backgroundColor: colorVars["--color-accent-muted"],
    backgroundImage: {
      default: null,
      ":hover": `linear-gradient(${HOVER}, ${HOVER})`,
    },
  },
  // Keeps the check's box on every row so labels line up.
  hidden: { visibility: "hidden" },
  noShrink: { flexShrink: 0 },
  // The sm IconButton is taller than a compact row's text line; pulled into
  // the row's own block padding so it never sets the row height.
  rowAction: { marginBlock: `calc(-1 * ${spacingVars["--spacing-1"]})` },
});

// One selectable row.
export interface PickerRow {
  id: string;
  label: string;
  description?: string;
  // What the search query is matched against — not necessarily the label
  // (see `WorktreePicker`, which also searches the checked-out branch name).
  searchText: string;
  // The checked-out one; the highlight starts on it.
  isCurrent: boolean;
  isDisabled?: boolean;
  onSelect: () => void;
  // Deletes it, asking first; rejects with git's reason when it refuses
  // without `isForced`. Without it the row can't be deleted.
  onDelete?: (isForced: boolean) => Promise<void>;
}

// A row: the current one checked, its trash revealed on hover or highlight
// (layout-preserving, so revealing it never changes the row's height).
function PickerRowItem({
  row,
  rowProps,
  revealProps,
  isHighlighted,
  onHighlight,
  onAskDelete,
}: {
  row: PickerRow;
  rowProps: RowProps;
  revealProps: RowRevealProps;
  isHighlighted: boolean;
  onHighlight: () => void;
  onAskDelete: () => void;
}) {
  const { getContainerProps, getContentRevealProps } = useContainerReveal();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isHighlighted) ref.current?.scrollIntoView({ block: "nearest" });
  }, [isHighlighted]);
  return (
    <Stack
      ref={ref}
      {...getContainerProps({
        hoverDelay: 120,
        forceState: isHighlighted ? "active" : undefined,
      })}
    >
      <Item
        {...rowProps}
        {...revealProps}
        onMouseEnter={() => {
          revealProps.onMouseEnter();
          onHighlight();
        }}
        onFocus={() => {
          revealProps.onFocus();
          onHighlight();
        }}
        density="compact"
        label={row.label}
        description={row.description}
        isSelected={row.isCurrent}
        isDisabled={row.isDisabled}
        onClick={row.onSelect}
        startContent={
          <HStack
            align="center"
            xstyle={[styles.noShrink, !row.isCurrent && styles.hidden]}
          >
            <Check
              size={14}
              aria-label={row.isCurrent ? "Current" : undefined}
            />
          </HStack>
        }
        endContent={
          row.onDelete && (
            <HStack
              {...getContentRevealProps({ isLayoutPreserved: true })}
              aria-hidden
            >
              <IconButton
                variant="ghost"
                size="sm"
                tabIndex={-1}
                label={`Delete ${row.label}`}
                icon={<Trash2 size={14} />}
                xstyle={styles.rowAction}
                onClick={(e) => {
                  e.stopPropagation();
                  onAskDelete();
                }}
              />
            </HStack>
          )
        }
        xstyle={[
          rowFocusStyles.ring,
          styles.row,
          isHighlighted && styles.highlighted,
        ]}
      />
    </Stack>
  );
}

// The list view shared by both checkout pickers: a search field, the rows,
// and a "New …" action at the foot. Focus starts in the search box, where
// Enter picks the highlighted row and ↑ ↓ go into the list
// (`useRowList`); ↑ on its first row comes back to the search box. Delete, the
// trash or the row's menu swaps the row for a confirm card (`DeleteConfirm`).
export default function PickerList({
  label,
  searchPlaceholder,
  createLabel,
  onCreate,
  rows,
  footer,
}: {
  // Names the list ("Branches").
  label: string;
  searchPlaceholder: string;
  createLabel: string;
  onCreate: () => void;
  rows: PickerRow[];
  footer?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string | null>(null);
  // The row whose delete is being confirmed.
  const [deleting, setDeleting] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const needle = query.trim().toLowerCase();
  const matches = needle
    ? rows.filter((r) => r.searchText.toLowerCase().includes(needle))
    : rows;
  const ids = matches.map((r) => r.id);
  const current = matches.find((r) => r.isCurrent)?.id;
  const active =
    highlighted !== null && ids.includes(highlighted)
      ? highlighted
      : ((needle ? undefined : current) ?? ids[0]);

  const { listProps, getRowProps, focusRow } = useRowList({
    ids,
    selectedId: current,
    selection: "selected",
    onNavigate: (event, id) => {
      if (event.key === "ArrowUp" && id === ids[0]) {
        searchRef.current?.focus();
        return null;
      }
      if (event.key === "Delete") {
        if (rows.find((r) => r.id === id)?.onDelete) setDeleting(id);
        return null;
      }
      return undefined;
    },
  });

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (active === undefined) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const at = ids.indexOf(active) + step;
      const next = ids[(at + ids.length) % ids.length];
      if (next !== undefined) focusRow(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = matches.find((r) => r.id === active);
      if (row && !row.isDisabled) row.onSelect();
    }
  }

  return (
    <VStack gap={2}>
      <TextInput
        ref={searchRef}
        label={searchPlaceholder}
        isLabelHidden
        size="sm"
        startIcon={Search}
        placeholder={searchPlaceholder}
        value={query}
        onChange={(value) => {
          setQuery(value);
          setHighlighted(null);
        }}
        onKeyDown={onSearchKeyDown}
        hasAutoFocus
      />
      {matches.length > 0 ? (
        <VStack
          {...listProps}
          aria-label={label}
          gap={0.5}
          isScrollable
          xstyle={styles.list}
        >
          {matches.map((row, i) => (
            <RowFrame
              key={row.id}
              rowId={row.id}
              menuLabel={`${row.label} options`}
              actions={
                row.onDelete && row.id !== deleting
                  ? [
                      {
                        id: "delete",
                        label: "Delete…",
                        icon: Trash2,
                        shortcut: "Delete",
                        isDestructive: true,
                        onSelect: () => setDeleting(row.id),
                      },
                    ]
                  : undefined
              }
            >
              {({ revealProps }) =>
                row.onDelete && row.id === deleting ? (
                  <DeleteConfirm
                    label={row.label}
                    onDelete={row.onDelete}
                    onCancel={() => setDeleting(null)}
                  />
                ) : (
                  <PickerRowItem
                    row={row}
                    rowProps={getRowProps(row.id, {
                      label: row.label,
                      posInSet: i + 1,
                      setSize: matches.length,
                      isDisabled: row.isDisabled,
                      hasMenu: row.onDelete !== undefined,
                    })}
                    revealProps={revealProps}
                    isHighlighted={row.id === active}
                    onHighlight={() => setHighlighted(row.id)}
                    onAskDelete={() => setDeleting(row.id)}
                  />
                )
              }
            </RowFrame>
          ))}
        </VStack>
      ) : (
        <VStack paddingInline={2} paddingBlock={3}>
          <Text type="supporting" color="secondary">
            {rows.length === 0 ? "Nothing here yet." : "No matches."}
          </Text>
        </VStack>
      )}
      {footer}
      <Divider />
      <Button
        variant="ghost"
        size="sm"
        label={createLabel}
        icon={<Plus size={14} />}
        onClick={onCreate}
      />
    </VStack>
  );
}
