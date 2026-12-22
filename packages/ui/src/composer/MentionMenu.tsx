import { File, Folder, type LucideIcon, MessagesSquare } from "lucide-react";
import type { RefObject } from "react";
import { MenuRow } from "../thread";
import ComposerMenu from "./ComposerMenu";

// One row of the `@` menu: a file or folder of the checkout, or a thread.
export type MentionOption =
  | {
      kind: "file";
      // Relative to the checkout.
      path: string;
      isDir: boolean;
      // The file's own icon (its tab's); a plain file's without one.
      icon?: LucideIcon;
    }
  // `isSide`: a side thread of the thread being typed in.
  | { kind: "thread"; id: string; label: string; isSide: boolean };

export interface MentionMenuState {
  matches: MentionOption[];
  activeIndex: number;
  onSelect: (option: MentionOption) => void;
  onActiveIndexChange: (index: number) => void;
}

function keyOf(option: MentionOption): string {
  return option.kind === "file" ? `file:${option.path}` : `thread:${option.id}`;
}

function groupOf(option: MentionOption): string {
  return option.kind === "file" ? "Files" : "Threads";
}

// The `@` picker anchored above the message box — the slash menu's twin
// (`SlashCommandMenu`), in the same palette row style (`ComposerMenu`), and
// presentational the same way: what matches and the highlight are the app's
// (it searches the checkout), the keys `ComposerView`'s, and focus stays in
// the textarea. A file's row is its icon (a folder for a directory), its
// name, then its folder muted and truncating. The threads whose title
// matches follow under a **Threads** heading (the files then get a **Files**
// one): the palette's thread icon and the thread's name ("Task 12 · title",
// "Project thread", a title); a side thread's is marked as one, muted.
// They're all this thread's project's, so no project is named.
export default function MentionMenu({
  matches,
  activeIndex,
  onSelect,
  onActiveIndexChange,
  anchorRef,
}: MentionMenuState & { anchorRef: RefObject<HTMLElement | null> }) {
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
      renderRow={(option) => {
        if (option.kind === "thread") {
          return (
            <MenuRow
              icon={MessagesSquare}
              label={option.label}
              detail={option.isSide ? "Side thread" : undefined}
            />
          );
        }
        const cut = option.path.lastIndexOf("/");
        const name = cut >= 0 ? option.path.slice(cut + 1) : option.path;
        const dir = cut >= 0 ? option.path.slice(0, cut) : "";
        return (
          <MenuRow
            icon={option.isDir ? Folder : (option.icon ?? File)}
            label={option.isDir ? `${name}/` : name}
            detail={dir || undefined}
          />
        );
      }}
    />
  );
}
