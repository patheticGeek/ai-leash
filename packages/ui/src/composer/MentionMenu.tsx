import {
  File,
  Folder,
  Globe,
  MessagesSquare,
  Play,
  SquareTerminal,
  Terminal,
} from "lucide-react";
import type { RefObject } from "react";
import { MenuRow } from "../thread";
import ComposerMenu from "./ComposerMenu";
import type { MentionOption } from "./mentionOption";

export interface MentionMenuState {
  matches: MentionOption[];
  activeIndex: number;
  onSelect: (option: MentionOption) => void;
  onActiveIndexChange: (index: number) => void;
}

function keyOf(option: MentionOption): string {
  const id = option.kind === "file" ? option.path : option.id;
  return `${option.kind}:${id}`;
}

const GROUPS = {
  file: "Files",
  thread: "Threads",
  terminal: "Terminals",
  browser: "Browser tabs",
} as const;

const groupOf = (option: MentionOption) => GROUPS[option.kind];

// A terminal's row has its tab's icon.
const TERMINAL_ICONS = {
  shell: SquareTerminal,
  action: Play,
  background: Terminal,
} as const;

// The `@` picker anchored above the message box — the slash menu's twin
// (`SlashCommandMenu`), in the same palette row style (`ComposerMenu`), and
// presentational the same way: what matches and the highlight are the app's
// (it searches the checkout), the keys `ComposerView`'s, and focus stays in
// the textarea. A file's row is its icon (a folder for a directory), its
// name, then its folder muted and truncating. The threads whose title
// matches follow under a **Threads** heading (the files then get a **Files**
// one): the palette's thread icon and the thread's name
// ("Project thread" or a title); a side thread's is marked as one, muted.
// They're all this thread's project's, so no project is named. Then
// **Terminals** and **Browser tabs**, each its tab's icon and name.
export default function MentionMenu({
  matches,
  activeIndex,
  onSelect,
  onActiveIndexChange,
  anchorRef,
  label = "Mention a file, thread, terminal or Browser tab",
}: MentionMenuState & {
  anchorRef: RefObject<HTMLElement | null>;
  /** What the menu is called: the kinds it offers. */
  label?: string;
}) {
  const hasHeadings = matches.some((m) => m.kind !== "file");
  return (
    <ComposerMenu
      anchorRef={anchorRef}
      label={label}
      items={matches}
      activeIndex={activeIndex}
      getKey={keyOf}
      getGroup={hasHeadings ? groupOf : undefined}
      onSelect={onSelect}
      onActiveIndexChange={onActiveIndexChange}
      emptyText="Nothing to mention matches."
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
        if (option.kind === "terminal") {
          const Icon = TERMINAL_ICONS[option.source];
          return <MenuRow icon={Icon} label={option.label} />;
        }
        if (option.kind === "browser") {
          return <MenuRow icon={Globe} label={option.label} />;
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
