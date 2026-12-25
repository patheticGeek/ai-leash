import type { ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import { GitBranch } from "lucide-react";
import { useState } from "react";
import { BranchForm, BranchRows } from "./BranchForm";
import {
  BRANCH_PAGE_TITLES,
  type BranchPick,
  isBranchPage,
} from "./branchPages";
import {
  CHECKOUT_SHEETS,
  type CheckoutPick,
  type CheckoutSheetName,
  freeBranches,
  mainCheckoutDetail,
} from "./checkoutPick";
import { gitTitle } from "./gitTool";
import { PhoneDivider, PhoneRows, PhoneSection, RadioRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import { useLastShown } from "./useLastShown";

export interface CheckoutSheetProps {
  // Whichever is open on the screen; closed when it's none of its pages.
  sheet: string | null;
  onSheetChange: OnSheetChange<CheckoutSheetName>;
  checkouts: ProjectCheckouts;
  value: CheckoutPick;
  onChange: (value: CheckoutPick) => void;
  // A name no branch has, for a new worktree's.
  suggestBranch: () => string;
  // To switch the main checkout's branch, or delete some. Left out where that
  // isn't possible.
  onManage?: () => void;
}

const NEW = "new";
const MAIN = "main";

// Where a new thread works, as the desktop's worktree picker has it: the main
// checkout, a worktree made for it, or one there is. A new one has a page of its
// own, and is only made once the thread starts.
export function CheckoutSheet({
  sheet,
  onSheetChange,
  checkouts,
  value,
  onChange,
  suggestBranch,
  onManage,
}: CheckoutSheetProps) {
  const { worktrees } = checkouts;
  const shown = CHECKOUT_SHEETS.find((name) => name === sheet) ?? null;
  const page = useLastShown(shown);
  const newBranch = (): BranchPick => ({
    branch: suggestBranch(),
    base: checkouts.branch ?? checkouts.branches[0] ?? "HEAD",
  });
  // What's being filled in isn't picked yet.
  const [draft, setDraft] = useState<BranchPick>(() =>
    value.kind === "new" ? value : newBranch(),
  );
  const close = () => onSheetChange(null, true);
  const back = () => onSheetChange(null);
  const free = freeBranches(checkouts);

  const pages = {
    checkout: () => (
      <>
        <RadioRows
          label="Works in"
          rows={[
            {
              value: MAIN,
              name: "Main checkout",
              description: mainCheckoutDetail(checkouts),
            },
            {
              value: NEW,
              name: "New worktree",
              description:
                value.kind === "new"
                  ? value.branch
                  : "A folder and branch of its own",
            },
          ]}
          value={value.kind === "worktree" ? undefined : value.kind}
          onChange={(kind) => {
            if (kind === NEW) {
              setDraft(value.kind === "new" ? value : newBranch());
              onSheetChange("worktree");
              return;
            }
            onChange({ kind: "main" });
            close();
          }}
        />
        {worktrees.length > 0 && (
          <PhoneSection title="Existing worktrees">
            <RadioRows
              label="Existing worktrees"
              rows={worktrees.map(({ path, branch }) => ({
                value: path,
                name: folderName(path),
                description: branch ?? "No branch",
              }))}
              value={value.kind === "worktree" ? value.path : undefined}
              onChange={(path) => {
                onChange({ kind: "worktree", path });
                close();
              }}
            />
          </PhoneSection>
        )}
        {onManage && (
          <>
            <PhoneDivider />
            <PhoneRows
              label="Manage"
              rows={[
                {
                  id: "git",
                  label: gitTitle(true),
                  icon: GitBranch,
                  hasChevron: true,
                },
              ]}
              onActivate={onManage}
            />
          </>
        )}
      </>
    ),
    worktree: () => (
      <BranchForm
        branches={checkouts.branches}
        free={free}
        value={draft}
        onChange={setDraft}
        onNewBranch={() => setDraft(newBranch())}
        onOpenPage={onSheetChange}
        submitLabel="Use this worktree"
        onSubmit={() => {
          onChange({ kind: "new", ...draft });
          close();
        }}
      />
    ),
  };
  return (
    <PhoneSheet
      isOpen={shown !== null}
      onClose={close}
      title={
        isBranchPage(page)
          ? BRANCH_PAGE_TITLES[page]
          : page === "worktree"
            ? "New worktree"
            : "Works in"
      }
      onBack={page === "checkout" ? undefined : back}
    >
      {isBranchPage(page) ? (
        <BranchRows
          page={page}
          branches={checkouts.branches}
          free={free}
          value={draft}
          onPick={(next) => {
            setDraft(next);
            back();
          }}
        />
      ) : (
        pages[page ?? "checkout"]()
      )}
    </PhoneSheet>
  );
}
