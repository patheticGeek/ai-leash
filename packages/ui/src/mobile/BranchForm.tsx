import { Button } from "@astryxdesign/core/Button";
import { FieldStatus } from "@astryxdesign/core/FieldStatus";
import { VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { GitBranch, GitBranchPlus, GitCommitVertical } from "lucide-react";
import type { BranchPage, BranchPick } from "./branchPages";
import { PhoneRows, RadioRows } from "./PhoneRows";
import { SheetForm } from "./PhoneSheet";

// A new branch and what it's made off, or one there is, for a new worktree. The
// two are picked on pages of their own (`BranchRows`).
export function BranchForm({
  branches,
  free = [],
  value,
  onChange,
  onNewBranch,
  onOpenPage,
  error,
  submitLabel,
  isWorking = false,
  onSubmit,
}: {
  branches: readonly string[];
  // Those that can be picked instead of a new one.
  free?: readonly string[];
  value: BranchPick;
  onChange: (value: BranchPick) => void;
  // Back to a new one.
  onNewBranch: () => void;
  onOpenPage: (page: BranchPage) => void;
  // Why it couldn't be made.
  error?: string | null;
  submitLabel: string;
  isWorking?: boolean;
  onSubmit: () => void;
}) {
  const { branch, base } = value;
  const isNew = base !== null;
  const isTaken = isNew && branches.includes(branch.trim());
  const problem = isTaken ? "There's a branch with that name." : error;
  const canSubmit = branch.trim() !== "" && !isTaken && !isWorking;
  const rows = isNew
    ? [
        {
          id: "base",
          label: `Base branch: ${base}`,
          title: "Base branch",
          description: base,
          icon: GitCommitVertical,
          hasChevron: true,
        },
        ...(free.length > 0
          ? [
              {
                id: "branch",
                label: "Use an existing branch",
                icon: GitBranch,
                hasChevron: true,
              },
            ]
          : []),
      ]
    : [
        {
          id: "branch",
          label: `Branch: ${branch}`,
          title: "Branch",
          description: branch,
          icon: GitBranch,
          hasChevron: true,
        },
        { id: "new", label: "Make a new branch", icon: GitBranchPlus },
      ];
  return (
    <VStack gap={2}>
      {isNew && (
        <SheetForm
          onSubmit={() => {
            if (canSubmit) onSubmit();
          }}
        >
          <TextInput
            label="New branch name"
            width="100%"
            placeholder="my-feature"
            value={branch}
            onChange={(name) => onChange({ branch: name, base })}
            status={problem ? { type: "error", message: problem } : undefined}
          />
        </SheetForm>
      )}
      <PhoneRows
        label="Branch"
        rows={rows}
        onActivate={(id) => {
          if (id === "new") onNewBranch();
          else onOpenPage(id as BranchPage);
        }}
      />
      {!isNew && problem && (
        <SheetForm>
          <FieldStatus type="error" message={problem} />
        </SheetForm>
      )}
      <SheetForm>
        <Button
          variant="primary"
          size="lg"
          width="100%"
          label={submitLabel}
          isLoading={isWorking}
          isDisabled={!canSubmit}
          onClick={onSubmit}
        />
      </SheetForm>
    </VStack>
  );
}

// A page of its own to pick one of `BranchForm`'s branches on.
export function BranchRows({
  page,
  branches,
  free,
  value,
  onPick,
}: {
  page: BranchPage;
  branches: readonly string[];
  free: readonly string[];
  value: BranchPick;
  onPick: (value: BranchPick) => void;
}) {
  const { branch, base } = value;
  const isBase = page === "base";
  // Such as a commit, with nothing checked out.
  const bases =
    base === null || branches.includes(base) ? branches : [base, ...branches];
  return (
    <RadioRows
      label={isBase ? "Base branch" : "Existing branch"}
      rows={(isBase ? bases : free).map((name) => ({ value: name, name }))}
      value={isBase ? (base ?? undefined) : base === null ? branch : undefined}
      onChange={(name) =>
        onPick(isBase ? { branch, base: name } : { branch: name, base: null })
      }
    />
  );
}
