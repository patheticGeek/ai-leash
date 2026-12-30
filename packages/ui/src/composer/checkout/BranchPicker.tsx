import type { GitBranch } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Popover } from "@astryxdesign/core/Popover";
import { GitBranch as GitBranchIcon } from "lucide-react";
import { useState } from "react";
import { useAsyncAction } from "../../primitives/useAsyncAction";
import { baseBranchOf } from "./baseBranch";
import { CreatePanel, NewBranchFields } from "./CreatePanel";
import PickerList from "./PickerList";
import PickerTrigger from "./PickerTrigger";
import { PICKER_WIDTH } from "./pickerWidth";

export interface BranchPickerProps {
  // The checked-out branch; null when detached.
  branch: string | null;
  // It can't be switched: a new thread's worktree is only made when it starts.
  isFixed?: boolean;
  // The repo's branches, listed when it opens (`onOpen`).
  branches: GitBranch[];
  // They change outside the app too, so list them again.
  onOpen: () => void;
  // Each rejects with git's reason when it can't.
  onSelect: (name: string) => Promise<void>;
  onCreate: (name: string, base: string) => Promise<void>;
  onDelete: (name: string, isForced: boolean) => Promise<void>;
}

// Which branch is checked out in the thread's directory: switch to one,
// create-and-switch to a new one, or delete one.
export default function BranchPicker({
  branch,
  isFixed = false,
  branches,
  onOpen,
  onSelect,
  onCreate,
  onDelete,
}: BranchPickerProps) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newBranch, setNewBranch] = useState("");
  const [pickedBase, setPickedBase] = useState<string | null>(null);
  const baseBranch = baseBranchOf(branches, pickedBase);
  const action = useAsyncAction();

  function closePopover(next: boolean) {
    setOpen(next);
    if (next) onOpen();
    else {
      setCreating(false);
      action.clearError();
    }
  }

  function showList() {
    setCreating(false);
    action.clearError();
  }

  async function pick(name: string) {
    if (await action.run(() => onSelect(name))) closePopover(false);
  }

  const canSubmit = !!newBranch.trim() && !!baseBranch && !action.pending;
  async function submitNew() {
    if (!canSubmit || !baseBranch) return;
    const ok = await action.run(() => onCreate(newBranch.trim(), baseBranch));
    if (ok) {
      closePopover(false);
      setNewBranch("");
    }
  }

  if (isFixed) {
    return (
      <PickerTrigger
        icon={GitBranchIcon}
        label="Branch"
        name={branch ?? "detached"}
        isDisabled
        tooltip="The new worktree is made when the thread starts"
      />
    );
  }

  return (
    <Popover
      isOpen={open}
      onOpenChange={closePopover}
      label="Branches"
      placement="above"
      alignment="end"
      width={PICKER_WIDTH}
      // Only while open, so the search and any half-done delete start
      // fresh each time.
      content={
        !open ? null : !creating ? (
          <PickerList
            label="Branches"
            searchPlaceholder="Search branches..."
            createLabel="New branch…"
            onCreate={() => {
              action.clearError();
              setCreating(true);
            }}
            rows={branches.map((b) => ({
              id: b.name,
              label: b.name,
              searchText: b.name,
              isCurrent: b.name === branch,
              isDisabled: action.pending,
              onSelect: () => void pick(b.name),
              onDelete: b.isCurrent
                ? undefined
                : (isForced) => onDelete(b.name, isForced),
            }))}
            footer={
              action.error && (
                <Banner
                  status="error"
                  collapsible={false}
                  title="Couldn't switch branch"
                  description={action.error}
                />
              )
            }
          />
        ) : (
          <CreatePanel
            title="New branch"
            canSubmit={canSubmit}
            submitting={action.pending}
            onBack={showList}
            onSubmit={submitNew}
          >
            <NewBranchFields
              name={newBranch}
              onNameChange={(name) => {
                setNewBranch(name);
                action.clearError();
              }}
              onEnter={() => void submitNew()}
              baseBranch={baseBranch}
              onBaseBranchChange={setPickedBase}
              branches={branches}
              error={action.error}
            />
          </CreatePanel>
        )
      }
    >
      <PickerTrigger
        icon={GitBranchIcon}
        label="Branch"
        name={branch ?? "detached"}
      />
    </Popover>
  );
}
