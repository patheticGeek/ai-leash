import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Token } from "@astryxdesign/core/Token";
import {
  Ban,
  FileText,
  Globe,
  MessageSquare,
  SquareTerminal,
} from "lucide-react";

// What dropping the dragged thread or tab here does: "mention" writes the
// thread in, "file", "terminal" and "browser" a file's, a terminal's or a
// Browser tab's mention, and "self" (it's this thread) nothing.
export type ThreadDrop = "mention" | "file" | "terminal" | "browser" | "self";

const DROPS = {
  mention: { label: "Drop to mention this thread", icon: MessageSquare },
  file: { label: "Drop to mention this file", icon: FileText },
  terminal: { label: "Drop to mention this terminal", icon: SquareTerminal },
  browser: { label: "Drop to mention this Browser tab", icon: Globe },
  self: { label: "A thread can't mention itself", icon: Ban },
} as const;

// The composer's drop target while a thread (a nav panel row, a tab or a task
// card), or a file's, terminal's or Browser tab's tab, is dragged over it, like
// the attachments drawer's "Drop to attach": dropping writes its mention in at
// the caret. Over the dragged thread's own composer it says the drop does
// nothing instead.
export default function ThreadDropDrawer({ state }: { state: ThreadDrop }) {
  const { label, icon: Icon } = DROPS[state];
  return (
    <ChatComposerDrawer label="Mention" aria-label="Mention">
      <Token label={label} icon={<Icon size={14} />} />
    </ChatComposerDrawer>
  );
}
