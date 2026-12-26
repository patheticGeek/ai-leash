import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Search } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState, PanelSkeletonRows } from "../panels/PanelStates";
import { ThreadRowDetail } from "./ThreadRowDetail";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { findThreads, type ThreadRow } from "./threadRows";

export interface SearchSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  // The latest first.
  threads: readonly ThreadRow[];
  // More of them are on their way.
  isLoading: boolean;
  // Why some that match may not be there.
  note?: string;
  onOpenThread: (id: string) => void;
}

// Finds a thread by its title, its task or its project, a done one too.
export function SearchSheet({
  isOpen,
  onOpenChange,
  ...search
}: SearchSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Search threads"
      height="tall"
    >
      {isOpen && <Results {...search} />}
    </BottomSheet>
  );
}

function Results({
  query,
  onQueryChange,
  threads,
  isLoading,
  note,
  onOpenThread,
}: Omit<SearchSheetProps, "isOpen" | "onOpenChange">) {
  const found = findThreads(threads, query);
  return (
    <VStack gap={4}>
      <TextInput
        label="Search threads"
        isLabelHidden
        size="lg"
        placeholder="Search threads"
        startIcon={<Icon icon={Search} size="sm" />}
        hasAutoFocus
        hasClear
        value={query}
        onChange={onQueryChange}
      />
      {found.length === 0 && isLoading ? (
        <PanelSkeletonRows />
      ) : found.length === 0 ? (
        <PanelEmptyState
          icon={Search}
          title="No threads found"
          description="Try a word of its title, or its project."
        />
      ) : (
        <PanelRows
          label="Threads"
          isInset={false}
          onActivate={onOpenThread}
          rows={found.map((row) => ({
            id: row.id,
            label: row.title,
            description: <ThreadRowDetail row={row} />,
            startContent: <ThreadStatusIcon status={row.status} />,
          }))}
        />
      )}
      {note && (
        <Text type="supporting" color="secondary">
          {note}
        </Text>
      )}
    </VStack>
  );
}
