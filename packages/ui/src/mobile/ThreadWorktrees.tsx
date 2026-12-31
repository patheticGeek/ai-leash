import type { FixedWorktree } from "@ai-leash/core/workspace";
import { useToast } from "@astryxdesign/core/Toast";
import type { ReactNode } from "react";
import { useAsyncAction } from "../primitives/useAsyncAction";
import { CheckoutSheet, type CheckoutSheetProps } from "./CheckoutSheet";
import type { ProjectCheckouts } from "./checkoutPick";
import { newBranchOf } from "./checkoutPick";
import type { OnSheetChange } from "./PhoneSheet";
import type { ThreadSheet } from "./threadSheets";
import type { WorksIn } from "./UnderMessageBox";

/** Where a thread that has started works, and moving it. */
export interface ThreadWorktrees
  extends Pick<CheckoutSheetProps, "value" | "suggestBranch"> {
  // Null until the computer has said.
  checkouts: ProjectCheckouts | null;
  // Why it can't move. Null: it can.
  fixed: FixedWorktree | null;
  // Rejects with why it can't.
  onChange: (value: CheckoutSheetProps["value"]) => Promise<void>;
}

// What the line under a thread's message box does about its worktree, and the
// sheet that opens there: the new thread's, but it moves the thread at once.
export function useThreadWorktrees(
  worktrees: ThreadWorktrees | null,
  sheet: ThreadSheet | null,
  onSheetChange: OnSheetChange<ThreadSheet>,
): {
  worksIn: Pick<WorksIn, "onOpen" | "onQuickNew" | "isQuickNewDisabled">;
  sheet: ReactNode;
} {
  const quick = useAsyncAction();
  const showToast = useToast();
  if (!worktrees?.checkouts || worktrees.fixed?.isForNow === false) {
    return { worksIn: {}, sheet: null };
  }
  const { checkouts, value, fixed, suggestBranch, onChange } = worktrees;
  const quickNew = () =>
    quick.run(async () => {
      try {
        const branch = newBranchOf(checkouts, suggestBranch);
        await onChange({ kind: "new", ...branch });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        const body = `Couldn't create the worktree: ${why}`;
        showToast({ type: "error", body });
      }
    });
  return {
    worksIn: {
      onOpen: () => onSheetChange("checkout"),
      onQuickNew: () => void quickNew(),
      isQuickNewDisabled: quick.pending || fixed !== null,
    },
    sheet: (
      <CheckoutSheet
        sheet={sheet}
        onSheetChange={(next, isAll) => {
          // Its branches are on a screen of their own (`GitScreen`).
          if (next === "branches" || next === "new-branch") return;
          onSheetChange(next, isAll);
        }}
        checkouts={checkouts}
        value={value}
        onChange={onChange}
        isStarted
        blocked={fixed?.why}
        suggestBranch={suggestBranch}
      />
    ),
  };
}
