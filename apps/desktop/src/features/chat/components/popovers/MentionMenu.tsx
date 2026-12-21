import { Folder, MessagesSquare } from "lucide-react";
import type { RefObject } from "react";
import { fileIcon } from "../../../tabs/fileIcon";
import type { MentionItem } from "../../hooks/useMentionPicker";
import ComposerMenu, { MenuRow } from "./ComposerMenu";

function keyOf(item: MentionItem): string {
  return item.kind === "file"
    ? `file:${item.candidate.path}`
    : `chat:${item.id}`;
}

function groupOf(item: MentionItem): string {
  return item.kind === "file" ? "Files" : "Chats";
}

// The `@` picker anchored above the chat input — the slash menu's twin
// (`SlashCommandMenu`), in the same palette row style (`ComposerMenu`), and
// presentational the same way: what matches, the highlight and the keys
// live in `useMentionPicker`, focus stays in the textarea. A file's row is
// its tab icon (`fileIcon`; a folder for a directory), its name, then its
// folder muted and truncating. The chats whose title matches follow under
// a **Chats** heading (the files then get a **Files** one): the palette's
// chat icon, the chat's name ("Task 12 · title", "Project chat", a title)
// and its project muted. The file search runs in the backend and returns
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
  const hasChats = matches.some((m) => m.kind === "chat");
  return (
    <ComposerMenu
      anchorRef={anchorRef}
      label="Mention a file or chat"
      items={matches}
      activeIndex={activeIndex}
      getKey={keyOf}
      getGroup={hasChats ? groupOf : undefined}
      onSelect={onSelect}
      onActiveIndexChange={onActiveIndexChange}
      emptyText="No matching files or chats."
      renderRow={(item) => {
        if (item.kind === "chat") {
          return (
            <MenuRow
              icon={MessagesSquare}
              label={item.label}
              detail={item.project}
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
