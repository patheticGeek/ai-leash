import { MenuRow } from "@ai-leash/ui/thread";
import { Folder, MessagesSquare } from "lucide-react";
import type { RefObject } from "react";
import { fileIcon } from "../../../tabs/fileIcon";
import type { MentionItem } from "../../hooks/useMentionPicker";
import ComposerMenu from "./ComposerMenu";

function keyOf(item: MentionItem): string {
  return item.kind === "file"
    ? `file:${item.candidate.path}`
    : `thread:${item.id}`;
}

function groupOf(item: MentionItem): string {
  return item.kind === "file" ? "Files" : "Threads";
}

// The `@` picker anchored above the thread input — the slash menu's twin
// (`SlashCommandMenu`), in the same palette row style (`ComposerMenu`), and
// presentational the same way: what matches, the highlight and the keys
// live in `useMentionPicker`, focus stays in the textarea. A file's row is
// its tab icon (`fileIcon`; a folder for a directory), its name, then its
// folder muted and truncating. The threads whose title matches follow under
// a **Threads** heading (the files then get a **Files** one): the palette's
// thread icon and the thread's name ("Task 12 · title", "Project thread", a
// title); a side thread's is marked as one, muted. They're all this
// thread's project's, so no project is named. The file search runs in the backend and returns
// paths only, so there are no match positions to mark.
export default function MentionMenu({
  matches,
  activeIndex,
  onSelect,
  onActiveIndexChange,
  anchorRef,
}: {
  matches: MentionItem[];
  activeIndex: number;
  onSelect: (item: MentionItem) => void;
  onActiveIndexChange: (index: number) => void;
  anchorRef: RefObject<HTMLElement | null>;
}) {
  const hasThreads = matches.some((m) => m.kind === "thread");
  return (
    <ComposerMenu
      anchorRef={anchorRef}
      label="Mention a file or thread"
      items={matches}
      activeIndex={activeIndex}
      getKey={keyOf}
      getGroup={hasThreads ? groupOf : undefined}
      onSelect={onSelect}
      onActiveIndexChange={onActiveIndexChange}
      emptyText="No matching files or threads."
      renderRow={(item) => {
        if (item.kind === "thread") {
          return (
            <MenuRow
              icon={MessagesSquare}
              label={item.label}
              detail={item.isSide ? "Side thread" : undefined}
            />
          );
        }
        const c = item.candidate;
        const cut = c.path.lastIndexOf("/");
        const name = cut >= 0 ? c.path.slice(cut + 1) : c.path;
        const dir = cut >= 0 ? c.path.slice(0, cut) : "";
        return (
          <MenuRow
            icon={c.isDir ? Folder : fileIcon(c.path)}
            label={c.isDir ? `${name}/` : name}
            detail={dir || undefined}
          />
        );
      }}
    />
  );
}
