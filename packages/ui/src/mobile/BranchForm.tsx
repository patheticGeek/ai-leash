import { Button } from "@astryxdesign/core/Button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";

/** A branch, which is made off `base` unless that's null. */
export interface BranchPick {
  branch: string;
  base: string | null;
}

const asOptions = (names: readonly string[]) =>
  names.map((name) => ({ value: name, label: name }));

// A new branch and what it's made off, or one there is, for a new worktree.
export function BranchForm({
  branches,
  free = [],
  value,
  onChange,
  onNewBranch,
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
  // Why it couldn't be made.
  error?: string | null;
  submitLabel: string;
  isWorking?: boolean;
  onSubmit: () => void;
}) {
  const { branch, base } = value;
  const isTaken = base !== null && branches.includes(branch.trim());
  const problem = isTaken ? "There's a branch with that name." : error;
  const status = problem
    ? { type: "error" as const, message: problem }
    : undefined;
  return (
    <VStack gap={3}>
      {free.length > 0 && (
        <SegmentedControl
          label="Branch"
          size="lg"
          layout="fill"
          value={base === null ? "existing" : "new"}
          onChange={(kind) => {
            if (kind === "new") onNewBranch();
            else onChange({ branch: free[0], base: null });
          }}
        >
          <SegmentedControlItem value="new" label="New branch" />
          <SegmentedControlItem value="existing" label="Existing branch" />
        </SegmentedControl>
      )}
      {base === null ? (
        <Selector
          label="Branch"
          size="lg"
          width="100%"
          value={branch}
          onChange={(name) => onChange({ branch: name, base })}
          options={asOptions(free)}
          status={status}
        />
      ) : (
        <>
          <TextInput
            label="New branch name"
            size="lg"
            placeholder="my-feature"
            value={branch}
            onChange={(name) => onChange({ branch: name, base })}
            status={status}
          />
          <Selector
            label="Base branch"
            size="lg"
            width="100%"
            value={base}
            onChange={(name) => onChange({ branch, base: name })}
            options={asOptions(
              branches.includes(base) ? branches : [base, ...branches],
            )}
          />
        </>
      )}
      <Button
        variant="secondary"
        size="lg"
        label={submitLabel}
        isLoading={isWorking}
        isDisabled={!branch.trim() || isTaken || isWorking}
        onClick={onSubmit}
      />
    </VStack>
  );
}
