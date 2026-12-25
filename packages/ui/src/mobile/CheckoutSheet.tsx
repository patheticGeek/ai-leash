import type { ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { GitBranch } from "lucide-react";
import { BranchForm } from "./BranchForm";
import { CheckRows } from "./CheckRows";
import {
  type CheckoutPick,
  freeBranches,
  mainCheckoutDetail,
} from "./checkoutPick";
import { gitTitle } from "./gitTool";

export interface CheckoutSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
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
// checkout, a worktree made for it, or one there is. A new one is only made
// once the thread starts, so its fields are here to come back to.
export function CheckoutSheet({
  isOpen,
  onOpenChange,
  checkouts,
  value,
  onChange,
  suggestBranch,
  onManage,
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
          <BranchForm
            branches={checkouts.branches}
            free={freeBranches(checkouts)}
            value={value}
            onChange={(next) => onChange({ kind: "new", ...next })}
            onNewBranch={() => onChange(newBranch())}
            submitLabel="Done"
            onSubmit={close}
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
        {onManage && (
          <Button
            variant="ghost"
            size="lg"
            label={gitTitle(true)}
            icon={<Icon icon={GitBranch} size="sm" />}
            onClick={onManage}
          />
        )}
      </VStack>
    </BottomSheet>
  );
}
