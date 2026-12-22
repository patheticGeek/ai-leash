import { fuzzyFilter } from "@ai-leash/core/text";
import {
  CommandPalette,
  CommandPaletteInput,
  useCommandPaletteContext,
} from "@astryxdesign/core/CommandPalette";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Text } from "@astryxdesign/core/Text";
import type {
  SearchableItem,
  SearchSource,
} from "@astryxdesign/core/Typeahead";
import * as stylex from "@stylexjs/stylex";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";

const styles = stylex.create({
  // The label takes the row and truncates; the project and key badges keep
  // their size at the end.
  label: { flex: 1, minWidth: 0 },
  end: { flexShrink: 0 },
});

export interface CommandPaletteItem {
  id: string;
  label: string;
  // Its heading; the groups keep the order they're first seen in.
  group: string;
  // An icon, or the panel chevron a fold command's own button shows.
  icon: LucideIcon | "chevronLeft" | "chevronRight";
  // Dim text at the row's end: a thread's project.
  hint?: string;
  // Text it's also found by, but that isn't shown (a task's `#number`).
  searchText?: string;
  // Its shortcut, as Astryx's `Kbd` spells it for this platform.
  keys?: string;
  onSelect: () => void;
}

export interface ThreadPaletteProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  items: readonly CommandPaletteItem[];
  // Types into the search for the user (the web demo's script): each new
  // value replaces what's there, and the user can type on from it.
  query?: string;
}

type PaletteOption = SearchableItem<{
  item: CommandPaletteItem;
  group: string;
}>;

// Puts each new `query` in the palette's search, which the palette itself
// holds. Rendered inside it, for its context.
function ScriptedQuery({ isOpen, query }: { isOpen: boolean; query: string }) {
  const setSearch = useCommandPaletteContext()?.setSearch;
  const latest = useRef(setSearch);
  useEffect(() => {
    latest.current = setSearch;
  });
  useEffect(() => {
    if (!isOpen) return;
    // After the palette's own effects: opening starts from an empty search,
    // and new `items` in the same render are searched for the query it had.
    queueMicrotask(() => latest.current?.(query));
  }, [isOpen, query]);
  return null;
}

// The Ctrl+K palette: jump to a project board or any open thread, or run a
// command. Astryx's `CommandPalette` owns the arrow keys, Enter and Escape;
// this filters the list itself (`fuzzyFilter`: fzf's ranking, case- and
// separator-blind, every word somewhere in the title, hint, search text or
// group, best matches first within a group).
export function ThreadPalette({
  isOpen,
  onOpenChange,
  items,
  query,
}: ThreadPaletteProps) {
  const options: PaletteOption[] = items.map((item) => ({
    id: item.id,
    label: item.label,
    auxiliaryData: { item, group: item.group },
  }));
  const groups = [...new Set(items.map((item) => item.group))];
  const searchSource: SearchSource<PaletteOption> = {
    bootstrap: () => options,
    // Ranked within each group; the groups keep their order.
    search: (query) =>
      groups.flatMap((group) =>
        fuzzyFilter(
          query,
          options.filter((o) => o.auxiliaryData?.group === group),
          (o) => [
            o.label,
            o.auxiliaryData?.item.hint ?? "",
            o.auxiliaryData?.item.searchText ?? "",
            group,
          ],
        ),
      ),
  };

  return (
    <CommandPalette
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Command palette"
      width="36rem"
      searchSource={searchSource}
      // The palette closes itself after a choice; this runs it.
      onValueChange={(id) => items.find((i) => i.id === id)?.onSelect()}
      input={
        <>
          <CommandPaletteInput placeholder="Jump to a thread, board or command…" />
          {query !== undefined && (
            <ScriptedQuery isOpen={isOpen} query={query} />
          )}
        </>
      }
      emptySearchText="No matches."
      renderItem={(option) => {
        const item = option.auxiliaryData?.item;
        return (
          <HStack gap={2} align="center" width="100%">
            {item && <Icon icon={item.icon} size="sm" color="secondary" />}
            <Text maxLines={1} xstyle={styles.label}>
              {option.label}
            </Text>
            {item?.hint && (
              <Text
                type="supporting"
                size="xsm"
                color="secondary"
                maxLines={1}
                xstyle={styles.end}
              >
                {item.hint}
              </Text>
            )}
            {item?.keys && <Kbd keys={item.keys} xstyle={styles.end} />}
          </HStack>
        );
      }}
    />
  );
}
