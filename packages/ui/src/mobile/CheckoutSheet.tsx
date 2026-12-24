import type { ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { CheckRows } from "./CheckRows";
import {
  type CheckoutPick,
  freeBranches,
  mainCheckoutDetail,
} from "./checkoutPick";

export interface CheckoutSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  checkouts: ProjectCheckouts;
  value: CheckoutPick;
  onChange: (value: CheckoutPick) => void;
  // A name no branch has, for a new worktree's.
  suggestBranch: () => string;
}

const NEW = "new";
const MAIN = "main";

// Where a new thread works, as the desktop's worktree picker has it: the main
// checkout, a worktree made for it, or one there is. A new one is only made
// once the thread starts, so its fields are here to come back to.
export function CheckoutSheet({
  isOpen,
  onOpenChange,
  checkouts,
  value,
  onChange,
  suggestBranch,
}: CheckoutSheetProps) {
  const { worktrees } = checkouts;
  const close = () => onOpenChange(false);
  const newBranch = (): CheckoutPick => ({
    kind: "new",
    branch: suggestBranch(),
    base: checkouts.branch ?? checkouts.branches[0] ?? "HEAD",
  });
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Where it works"
      height="hug"
    >
      <VStack gap={4}>
        <Text type="label">Where it works</Text>
        <CheckRows
          label="Where it works"
          rows={[
            {
              value: MAIN,
              name: "Main checkout",
              description: mainCheckoutDetail(checkouts),
            },
            {
              value: NEW,
              name: "New worktree",
              description: "A folder and branch of its own",
            },
          ]}
          value={value.kind === "worktree" ? undefined : value.kind}
          onChange={(kind) => {
            if (kind === NEW) {
              if (value.kind !== "new") onChange(newBranch());
              return;
            }
            onChange({ kind: "main" });
            close();
          }}
        />
        {value.kind === "new" && (
          <NewWorktree
            checkouts={checkouts}
            value={value}
            onChange={onChange}
            onNewBranch={() => onChange(newBranch())}
            onDone={close}
          />
        )}
        {worktrees.length > 0 && (
          <VStack gap={2}>
            <Text type="label">Existing worktrees</Text>
            <CheckRows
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
          </VStack>
        )}
      </VStack>
    </BottomSheet>
  );
}

function NewWorktree({
  checkouts,
  value: { branch, base },
  onChange,
  onNewBranch,
  onDone,
}: Pick<CheckoutSheetProps, "checkouts" | "onChange"> & {
  value: CheckoutPick & { kind: "new" };
  onNewBranch: () => void;
  onDone: () => void;
}) {
  const free = freeBranches(checkouts);
  const isTaken = base !== null && checkouts.branches.includes(branch);
  const asOptions = (names: readonly string[]) =>
    names.map((name) => ({ value: name, label: name }));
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
            else onChange({ kind: "new", branch: free[0], base: null });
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
          onChange={(name) => onChange({ kind: "new", branch: name, base })}
          options={asOptions(free)}
        />
      ) : (
        <>
          <TextInput
            label="New branch name"
            size="lg"
            placeholder="my-feature"
            value={branch}
            onChange={(name) => onChange({ kind: "new", branch: name, base })}
            status={
              isTaken
                ? { type: "error", message: "There's a branch with that name." }
                : undefined
            }
          />
          <Selector
            label="Base branch"
            size="lg"
            width="100%"
            value={base}
            onChange={(name) => onChange({ kind: "new", branch, base: name })}
            options={asOptions(
              checkouts.branches.includes(base)
                ? checkouts.branches
                : [base, ...checkouts.branches],
            )}
          />
        </>
      )}
      <Button
        variant="secondary"
        size="lg"
        label="Done"
        isDisabled={!branch.trim() || isTaken}
        onClick={onDone}
      />
    </VStack>
  );
}
