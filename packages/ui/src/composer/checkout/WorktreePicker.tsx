import type { GitBranch, GitWorktree } from "@ai-leash/core/types";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Layout";
import { Popover } from "@astryxdesign/core/Popover";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { FolderGit2, FolderPlus } from "lucide-react";
import { useState } from "react";
import { baseBranchOf } from "./baseBranch";
import { CreatePanel, NewBranchFields } from "./CreatePanel";
import PickerList from "./PickerList";
import PickerTrigger from "./PickerTrigger";
import { PICKER_WIDTH } from "./pickerWidth";
import { reasonOf, useAsyncAction } from "./useAsyncAction";
import { worktreeLabel } from "./worktreeLabel";

const styles = stylex.create({
  // Same backdrop as `PickerTrigger`, over the transcript fading out under
  // the composer.
  quick: {
    backgroundColor: colorVars["--color-background-surface"],
  },
});

const LOCKED_TOOLTIP = "The worktree is fixed once the thread has started";

export interface WorktreePickerProps {
  worktrees: GitWorktree[];
  // The thread's directory now, and the project's own (the primary checkout).
  activePath: string;
  projectRoot: string;
  // The repo's branches, for the create form.
  branches: GitBranch[];
  // Only a new thread's worktree can change; after that the trigger is
  // disabled.
  isEditable: boolean;
  // Worktrees and branches can be added or removed outside the app, so list
  // them again.
  onOpen: () => void;
  onSelect: (path: string, isPrimary: boolean) => void;
  // These reject with git's reason when it can't. `baseBranch` null: attach
  // `branch`, which exists, rather than make it.
  onCreate: (branch: string, baseBranch: string | null) => Promise<void>;
  onDelete: (path: string, isForced: boolean) => Promise<void>;
  // A new worktree in one click, on a new branch with a generated name, off
  // the checked-out one.
  onQuickCreate: () => Promise<void>;
  // A generated name for a new branch, so Create works straight away.
  suggestBranchName: () => string;
}

// Which worktree the thread runs in: pick one, create a new one on a new or
// existing branch, or delete one.
export default function WorktreePicker({
  worktrees,
  activePath,
  projectRoot,
  branches,
  isEditable,
  onOpen,
  onSelect,
  onCreate,
  onDelete,
  onQuickCreate,
  suggestBranchName,
}: WorktreePickerProps) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [branchName, setBranchName] = useState("");
  const [pickedBase, setPickedBase] = useState<string | null>(null);
  const baseBranch = baseBranchOf(branches, pickedBase);
  const create = useAsyncAction();
  const quick = useAsyncAction();
  const showToast = useToast();

  const pathOf = (w: GitWorktree) => (w.isPrimary ? projectRoot : w.path);
  const active = worktrees.find((w) => pathOf(w) === activePath);
  const label = active ? worktreeLabel(active) : "primary";

  if (!isEditable) {
    return (
      <PickerTrigger
        icon={FolderGit2}
        label="Worktree"
        name={label}
        isDisabled
        tooltip={LOCKED_TOOLTIP}
      />
    );
  }

  // A branch already checked out in another worktree can't be attached to
  // a new one too — git refuses ("already checked out").
  const usedBranches = new Set(
    worktrees.map((w) => w.branch).filter((b): b is string => !!b),
  );
  const availableBranches = branches.filter((b) => !usedBranches.has(b.name));

  function showList() {
    setCreating(false);
    create.clearError();
    setBranchName("");
  }

  function showCreate() {
    setMode("new");
    setBranchName(suggestBranchName());
    setCreating(true);
  }

  function closePopover(next: boolean) {
    setOpen(next);
    if (next) onOpen();
    else showList();
  }

  const canCreate =
    !create.pending &&
    (mode === "new" ? !!branchName.trim() && !!baseBranch : !!branchName);

  // The icon button beside the trigger.
  async function quickCreate() {
    await quick.run(async () => {
      try {
        await onQuickCreate();
      } catch (e) {
        showToast({
          type: "error",
          body: `Couldn't create the worktree: ${reasonOf(e)}`,
        });
        throw e;
      }
    });
  }

  async function submit() {
    if (!canCreate) return;
    const ok = await create.run(() =>
      onCreate(branchName.trim(), mode === "new" ? baseBranch : null),
    );
    if (ok) closePopover(false);
  }

  return (
    <HStack gap={1} align="center">
      <Popover
        isOpen={open}
        onOpenChange={closePopover}
        label="Worktrees"
        placement="above"
        alignment="start"
        width={PICKER_WIDTH}
        // Only while open, so the search and any half-done delete start
        // fresh each time.
        content={
          !open ? null : !creating ? (
            <PickerList
              label="Worktrees"
              searchPlaceholder="Search worktrees..."
              createLabel="New worktree…"
              onCreate={showCreate}
              rows={worktrees.map((w) => ({
                id: w.path,
                label: worktreeLabel(w),
                description: w.branch ?? undefined,
                searchText: `${worktreeLabel(w)} ${w.branch ?? ""}`,
                isCurrent: w === active,
                onSelect: () => {
                  onSelect(pathOf(w), w.isPrimary);
                  closePopover(false);
                },
                onDelete:
                  w.isPrimary || w === active
                    ? undefined
                    : (isForced) => onDelete(w.path, isForced),
              }))}
            />
          ) : (
            <CreatePanel
              title="New worktree"
              canSubmit={canCreate}
              submitting={create.pending}
              onBack={showList}
              onSubmit={submit}
            >
              <SegmentedControl
                label="Branch"
                size="sm"
                layout="fill"
                value={mode}
                onChange={(v) => {
                  const next = v as "new" | "existing";
                  setMode(next);
                  setBranchName(next === "new" ? suggestBranchName() : "");
                  create.clearError();
                }}
              >
                <SegmentedControlItem label="New branch" value="new" />
                <SegmentedControlItem
                  label="Existing branch"
                  value="existing"
                />
              </SegmentedControl>
              {mode === "new" ? (
                <NewBranchFields
                  name={branchName}
                  onNameChange={(name) => {
                    setBranchName(name);
                    create.clearError();
                  }}
                  onEnter={() => void submit()}
                  baseBranch={baseBranch}
                  onBaseBranchChange={setPickedBase}
                  branches={branches}
                  error={create.error}
                />
              ) : availableBranches.length === 0 ? (
                <VStack gap={1} paddingBlock={2}>
                  <Text weight="semibold">No unattached branches</Text>
                  <Text type="supporting" color="secondary">
                    Every branch already has a worktree. Make a new branch
                    instead.
                  </Text>
                </VStack>
              ) : (
                <Selector
                  label="Branch"
                  size="sm"
                  width="100%"
                  value={branchName || undefined}
                  onChange={(v) => {
                    setBranchName(v ?? "");
                    create.clearError();
                  }}
                  placeholder="Select a branch"
                  options={availableBranches.map((b) => b.name)}
                  status={
                    create.error
                      ? { type: "error", message: create.error }
                      : undefined
                  }
                />
              )}
            </CreatePanel>
          )
        }
      >
        <PickerTrigger icon={FolderGit2} label="Worktree" name={label} />
      </Popover>
      <IconButton
        variant="ghost"
        size="sm"
        label="New worktree"
        tooltip="New worktree on a new branch"
        icon={<FolderPlus size={14} />}
        isLoading={quick.pending}
        isDisabled={quick.pending}
        onClick={() => void quickCreate()}
        xstyle={styles.quick}
      />
    </HStack>
  );
}
