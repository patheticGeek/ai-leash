import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Search } from "lucide-react";
import { useState } from "react";
import { PanelRows } from "../panels/PanelRows";
import { PanelEmptyState } from "../panels/PanelStates";
import { ThreadRowDetail } from "./ThreadRowDetail";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { findThreads, type ThreadRow } from "./threadRows";

export interface SearchSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  // The latest first.
  threads: readonly ThreadRow[];
  onOpenThread: (id: string) => void;
}

// Finds a thread by its title, its task or its project, among all that the
// phone lists.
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
      {/* It begins empty each time. */}
      {isOpen && <Results {...search} />}
    </BottomSheet>
  );
}

function Results({
  threads,
  onOpenThread,
}: Pick<SearchSheetProps, "threads" | "onOpenThread">) {
  const [query, setQuery] = useState("");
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
        onChange={setQuery}
      />
      {found.length === 0 ? (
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
    </VStack>
  );
}
