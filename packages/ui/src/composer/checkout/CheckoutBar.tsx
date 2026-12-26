import { HStack, StackItem } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import BranchPicker, { type BranchPickerProps } from "./BranchPicker";
import WorktreePicker, { type WorktreePickerProps } from "./WorktreePicker";

const styles = stylex.create({
  // Shrinks (to its trigger's truncated name) but never grows. The
  // popover's anchor wrapper around the trigger is sized to the whole
  // button and can't be styled; a one-column grid with a `minmax(0, 1fr)`
  // track stretches it to this box instead, so the name truncates.
  picker: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    flexShrink: 1,
  },
});

export interface CheckoutBarProps {
  worktree: WorktreePickerProps;
  branch: BranchPickerProps;
}

// Sits directly below the composer: two ghost picker buttons, each opening
// a `Popover` above it (search, a compact list, inline create forms). No
// surface of its own — it holds controls (a `group`), not a message.
//
// Two independent pickers share the bar: which worktree (left) and which
// branch is checked out there (right, pinned to the far edge). They're
// separate because a worktree's checked-out branch can be changed on its
// own (`git checkout` inside it) without moving the thread to a different
// directory — and because what's checked out can also drift from outside the
// app entirely.
export default function CheckoutBar({ worktree, branch }: CheckoutBarProps) {
  // With a new worktree still to be made, the branch is the one it's made from,
  // or the one it's to check out.
  const { newWorktree } = worktree;
  const fixed = newWorktree && {
    branch: newWorktree.base ?? newWorktree.branch,
    isFixed: true,
  };
  return (
    <HStack
      role="group"
      aria-label="Checkout"
      align="center"
      justify="between"
      gap={3}
      paddingInline={1}
    >
      {/* Each picker's popover wraps its trigger in an element that can't
          shrink, so in a narrow pane the names never truncated and the
          branch ran past the edge. These let them give way. */}
      <StackItem xstyle={styles.picker}>
        <WorktreePicker {...worktree} />
      </StackItem>
      <StackItem xstyle={styles.picker}>
        <BranchPicker {...branch} {...fixed} />
      </StackItem>
    </HStack>
  );
}
