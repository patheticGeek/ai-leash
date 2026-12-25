import { Icon } from "@astryxdesign/core/Icon";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Search, SquareKanban } from "lucide-react";
import { PanelSkeletonRows } from "../panels/PanelStates";
import { PhoneNote, PhoneRows, PhoneSection } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import { ThreadRowDetail } from "./ThreadRowDetail";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import {
  boardName,
  findBoards,
  findThreads,
  THREAD_STATUS,
  type ThreadRow,
} from "./threadRows";

export interface SearchSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  // The projects in use, whose boards can be opened. The latest first, as the
  // threads.
  projects: readonly { id: string; name: string }[];
  threads: readonly ThreadRow[];
  // More of them are on their way.
  isLoading: boolean;
  // Why some that match may not be there.
  note?: string;
  onOpenBoard: (projectId: string) => void;
  onOpenThread: (id: string) => void;
}

const LABEL = "Jump to a thread or board";

// The desktop's command palette without its commands: finds a project's board, or
// a thread by its title, its task or its project, a done one too.
export function SearchSheet({
  isOpen,
  onOpenChange,
  query,
  onQueryChange,
  projects,
  threads,
  isLoading,
  note,
  onOpenBoard,
  onOpenThread,
}: SearchSheetProps) {
  const boards = isOpen ? findBoards(projects, query) : [];
  const found = isOpen ? findThreads(threads, query) : [];
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={() => onOpenChange(false)}
      title="Search"
      height="tall"
      top={
        isOpen && (
          <TextInput
            label={LABEL}
            isLabelHidden
            width="100%"
            placeholder={`${LABEL}…`}
            startIcon={<Icon icon={Search} size="md" />}
            hasAutoFocus
            hasClear
            value={query}
            onChange={onQueryChange}
          />
        )
      }
    >
      {boards.length > 0 && (
        <PhoneSection title="Projects">
          <PhoneRows
            label="Projects"
            onActivate={onOpenBoard}
            rows={boards.map(({ id, name }) => ({
              id,
              label: boardName(name),
              icon: SquareKanban,
              value: name,
            }))}
          />
        </PhoneSection>
      )}
      {found.length > 0 && (
        <PhoneSection title="Threads">
          <PhoneRows
            label="Threads"
            onActivate={onOpenThread}
            rows={found.map((row) => ({
              id: row.id,
              label: row.title,
              description: <ThreadRowDetail row={row} />,
              startContent: (
                <ThreadStatusIcon
                  status={row.status}
                  label={THREAD_STATUS[row.status].label}
                />
              ),
            }))}
          />
        </PhoneSection>
      )}
      {found.length === 0 && isLoading ? (
        <PanelSkeletonRows />
      ) : (
        boards.length + found.length === 0 && <PhoneNote>No matches.</PhoneNote>
      )}
      {note && <PhoneNote>{note}</PhoneNote>}
    </PhoneSheet>
  );
}
