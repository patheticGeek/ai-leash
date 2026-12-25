import { Icon } from "@astryxdesign/core/Icon";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Search } from "lucide-react";
import { PanelEmptyState, PanelSkeletonRows } from "../panels/PanelStates";
import { PhoneNote, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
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
  query,
  onQueryChange,
  threads,
  isLoading,
  note,
  onOpenThread,
}: SearchSheetProps) {
  const found = isOpen ? findThreads(threads, query) : [];
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={() => onOpenChange(false)}
      title="Search threads"
      height="tall"
      top={
        isOpen && (
          <TextInput
            label="Search threads"
            isLabelHidden
            width="100%"
            placeholder="Search threads"
            startIcon={<Icon icon={Search} size="md" />}
            hasAutoFocus
            hasClear
            value={query}
            onChange={onQueryChange}
          />
        )
      }
    >
      {found.length === 0 && isLoading ? (
        <PanelSkeletonRows />
      ) : found.length === 0 ? (
        <PanelEmptyState
          icon={Search}
          title="No threads found"
          description="Try a word of its title, or its project."
        />
      ) : (
        <PhoneRows
          label="Threads"
          onActivate={onOpenThread}
          rows={found.map((row) => ({
            id: row.id,
            label: row.title,
            description: <ThreadRowDetail row={row} />,
            startContent: <ThreadStatusIcon status={row.status} />,
          }))}
        />
      )}
      {note && <PhoneNote>{note}</PhoneNote>}
    </PhoneSheet>
  );
}
