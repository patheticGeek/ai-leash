import type { ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import { Banner } from "@astryxdesign/core/Banner";
import { Spinner } from "@astryxdesign/core/Spinner";
import { FolderPlus, GitBranch, Plus } from "lucide-react";
import { useState } from "react";
import { useAsyncAction } from "../composer/checkout/useAsyncAction";
import { BranchForm, BranchRows } from "./BranchForm";
import {
  BRANCH_PAGE_TITLES,
  type BranchPick,
  isBranchPage,
} from "./branchPages";
import {
  branchesElsewhere,
  CHECKOUT_SHEETS,
  type CheckoutPick,
  type CheckoutSheetName,
  freeBranches,
  mainCheckoutDetail,
  newBranchOf,
  PRIMARY,
  pickName,
} from "./checkoutPick";
import { gitTitle } from "./gitTool";
import {
  PhoneDivider,
  PhoneNote,
  PhoneRows,
  type RadioRow,
  RadioRows,
} from "./PhoneRows";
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
  // Checks a branch out where the thread is to work, and rejects with why it
  // can't be. Left out where that isn't possible.
  onSwitchBranch?: (branch: string, base: string | null) => Promise<void>;
  // The project's branches and worktrees, to delete some. Left out as that.
  onManage?: () => void;
}

const NEW = "\0new";
const MAIN = "\0main";

const TITLES: Record<Exclude<CheckoutSheetName, "base" | "branch">, string> = {
  checkout: "Worktrees",
  worktree: "New worktree",
  branches: "Branches",
  "new-branch": "New branch",
};

// Where a new thread works, as the desktop's pickers under its message box have
// it: one of the project's worktrees, or one that's made for it, and what's
// checked out there. A new worktree has a page of its own, and is only made once
// the thread starts; a branch is switched at once.
export function CheckoutSheet({
  sheet,
  onSheetChange,
  checkouts,
  value,
  onChange,
  suggestBranch,
  onSwitchBranch,
  onManage,
}: CheckoutSheetProps) {
  const { worktrees } = checkouts;
  const shown = CHECKOUT_SHEETS.find((name) => name === sheet) ?? null;
  const page = useLastShown(shown);
  const newBranch = () => newBranchOf(checkouts, suggestBranch);
  // What's being filled in isn't picked yet. None: the new worktree there is, or
  // else a suggestion.
  const [edited, setEdited] = useState<BranchPick | null>(null);
  const [suggested] = useState(newBranch);
  const draft = edited ?? (value.kind === "new" ? value : suggested);
  const switching = useAsyncAction();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const change = (next: BranchPick) => {
    setEdited(next);
    switching.clearError();
  };
  const close = () => onSheetChange(null, true);
  const back = () => onSheetChange(null);
  const free = freeBranches(checkouts);

  // Closed, whichever way: the next one begins anew.
  const [wasOpen, setWasOpen] = useState(shown !== null);
  if (wasOpen !== (shown !== null)) {
    setWasOpen(shown !== null);
    if (shown === null) {
      setEdited(null);
      switching.clearError();
    }
  }

  async function switchTo({ branch, base }: BranchPick) {
    if (!onSwitchBranch || switching.pending) return;
    setSwitchingTo(branch);
    if (await switching.run(() => onSwitchBranch(branch.trim(), base))) close();
  }

  const manageRow = onManage && {
    id: "git",
    label: gitTitle(true),
    icon: GitBranch,
    hasChevron: true,
    run: onManage,
  };
  // What a list ends with: one more of what it has.
  const more = (label: string, icon: typeof Plus, run: () => void) => {
    const rows = [{ id: "new", label, icon, hasChevron: true, run }].concat(
      manageRow ?? [],
    );
    return (
      <>
        <PhoneDivider />
        <PhoneRows
          label="More"
          rows={rows.map(({ run: _, ...row }) => row)}
          onActivate={(id) => rows.find((row) => row.id === id)?.run()}
        />
      </>
    );
  };

  const pages = {
    checkout: () => {
      const rows: RadioRow[] = [
        {
          value: MAIN,
          name: PRIMARY,
          description: mainCheckoutDetail(checkouts),
        },
        ...worktrees.map(({ path, branch }) => ({
          value: path,
          name: folderName(path),
          description: branch ?? undefined,
        })),
        ...(value.kind === "new"
          ? [{ value: NEW, name: "New worktree", description: value.branch }]
          : []),
      ];
      const picked = value.kind === "new" ? NEW : MAIN;
      return (
        <>
          <RadioRows
            label="Worktrees"
            rows={rows}
            value={value.kind === "worktree" ? value.path : picked}
            onChange={(id) => {
              if (id === MAIN) onChange({ kind: "main" });
              else if (id !== NEW) onChange({ kind: "worktree", path: id });
              close();
            }}
          />
          {more("New worktree…", FolderPlus, () => {
            setEdited(value.kind === "new" ? null : newBranch());
            onSheetChange("worktree");
          })}
        </>
      );
    },
    worktree: () => (
      <BranchForm
        branches={checkouts.branches}
        free={free}
        value={draft}
        onChange={setEdited}
        onNewBranch={() => setEdited(newBranch())}
        onOpenPage={onSheetChange}
        submitLabel="Use this worktree"
        onSubmit={() => {
          onChange({ kind: "new", ...draft });
          close();
        }}
      />
    ),
    branches: () => {
      const { branch } = pickName(value, checkouts);
      const elsewhere = branchesElsewhere(value, checkouts);
      const { pending, error } = switching;
      return (
        <>
          {error && (
            <Banner
              status="error"
              collapsible={false}
              title="Couldn't switch branch"
              description={error}
            />
          )}
          {checkouts.branches.length === 0 && (
            <PhoneNote>Nothing here yet.</PhoneNote>
          )}
          <RadioRows
            label="Branches"
            value={branch ?? undefined}
            rows={checkouts.branches.map((name) => {
              const where = elsewhere.get(name);
              return {
                value: name,
                name,
                description: where && `Checked out in ${where}`,
                isDisabled: where !== undefined || pending,
                endContent: pending && name === switchingTo && (
                  <Spinner size="sm" aria-label="Switching" />
                ),
              };
            })}
            onChange={(name) => {
              if (name === branch) close();
              else void switchTo({ branch: name, base: null });
            }}
          />
          {checkouts.branches.length > 0 &&
            more("New branch…", Plus, () => {
              const [first] = checkouts.branches;
              change({ branch: "", base: branch ?? first });
              onSheetChange("new-branch");
            })}
        </>
      );
    },
    "new-branch": () => (
      <BranchForm
        branches={checkouts.branches}
        value={draft}
        onChange={change}
        onNewBranch={() => {}}
        onOpenPage={onSheetChange}
        error={switching.error}
        submitLabel={switching.pending ? "Creating…" : "Create"}
        isWorking={switching.pending}
        onSubmit={() => void switchTo(draft)}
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
          : TITLES[page ?? "checkout"]
      }
      onBack={page === "checkout" || page === "branches" ? undefined : back}
    >
      {isBranchPage(page) ? (
        <BranchRows
          page={page}
          branches={checkouts.branches}
          free={free}
          value={draft}
          onPick={(next) => {
            change(next);
            back();
          }}
        />
      ) : (
        pages[page ?? "checkout"]()
      )}
    </PhoneSheet>
  );
}
