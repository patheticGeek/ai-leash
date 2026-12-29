import type { GitBranch, GitWorktree, NewWorktree } from "@ai-leash/core/types";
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
import { reasonOf, useAsyncAction } from "../../primitives/useAsyncAction";
import { baseBranchOf } from "./baseBranch";
import { CreatePanel, NewBranchFields } from "./CreatePanel";
import PickerList from "./PickerList";
import PickerTrigger from "./PickerTrigger";
import { PICKER_WIDTH } from "./pickerWidth";
import { worktreeLabel } from "./worktreeLabel";

const styles = stylex.create({
  // Same backdrop as `PickerTrigger`, over the transcript fading out under
  // the composer.
  quick: {
    backgroundColor: colorVars["--color-background-surface"],
  },
});

const NEW = "\0new";

const LOCKED_TOOLTIP =
  "Once the thread has started, only its agent can switch worktrees";

export interface WorktreePickerProps {
  worktrees: GitWorktree[];
  // The thread's directory now, and the project's own (the primary checkout).
  activePath: string;
  projectRoot: string;
  // The one that's chosen, to be made when the thread starts. Without `base`
  // its branch is there already.
  newWorktree?: NewWorktree | null;
  // The repo's branches, for the create form.
  branches: GitBranch[];
  // Only a new thread's worktree can change; after that the trigger is
  // disabled.
  isEditable: boolean;
  // Worktrees and branches can be added or removed outside the app, so list
  // them again.
  onOpen: () => void;
  onSelect: (path: string, isPrimary: boolean) => void;
  // Chooses a new worktree, made when the thread starts. `baseBranch` null:
  // it gets `branch`, which exists, rather than making it.
  onCreate: (branch: string, baseBranch: string | null) => void;
  // Rejects with git's reason when it can't.
  onDelete: (path: string, isForced: boolean) => Promise<void>;
  // Chooses a new worktree in one click, on a new branch with a generated
  // name, off the checked-out one.
  onQuickCreate: () => Promise<void>;
  // A generated name for a new branch, so Create works straight away.
  suggestBranchName: () => string;
}

// Which worktree the thread runs in: pick one, choose a new one on a new or
// existing branch, or delete one.
export default function WorktreePicker({
  worktrees,
  activePath,
  projectRoot,
  newWorktree = null,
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
  const quick = useAsyncAction();
  const showToast = useToast();

  const pathOf = (w: GitWorktree) => (w.isPrimary ? projectRoot : w.path);
  const active = newWorktree
    ? undefined
    : worktrees.find((w) => pathOf(w) === activePath);
  const current = active ? worktreeLabel(active) : "primary";
  const label = newWorktree ? "New worktree" : current;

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
  const usedBranches = new Set(worktrees.flatMap((w) => w.branch ?? []));
  const availableBranches = branches.filter((b) => !usedBranches.has(b.name));

  function showList() {
    setCreating(false);
    setBranchName("");
  }

  // With the one that's chosen, to change it.
  function showCreate() {
    setMode(newWorktree && !newWorktree.base ? "existing" : "new");
    setBranchName(newWorktree?.branch ?? suggestBranchName());
    setPickedBase(newWorktree?.base ?? null);
    setCreating(true);
  }

  function closePopover(next: boolean) {
    setOpen(next);
    if (next) onOpen();
    else showList();
  }

  // Git would only say so once the thread starts.
  const isTaken =
    mode === "new" && branches.some((b) => b.name === branchName.trim());
  const canCreate =
    !isTaken &&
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

  function submit() {
    if (!canCreate) return;
    onCreate(branchName.trim(), mode === "new" ? baseBranch : null);
    closePopover(false);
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
              rows={worktrees
                .map((w) => ({
                  id: w.path,
                  label: worktreeLabel(w),
                  description: w.branch,
                  searchText: `${worktreeLabel(w)} ${w.branch ?? ""}`,
                  isCurrent: w === active,
                  onSelect: () => {
                    onSelect(pathOf(w), w.isPrimary ?? false);
                    closePopover(false);
                  },
                  onDelete:
                    w.isPrimary || w === active
                      ? undefined
                      : (isForced: boolean) => onDelete(w.path, isForced),
                }))
                .concat(
                  newWorktree
                    ? {
                        id: NEW,
                        label: "New worktree",
                        description: newWorktree.branch,
                        searchText: `New worktree ${newWorktree.branch}`,
                        isCurrent: true,
                        onSelect: () => closePopover(false),
                        onDelete: undefined,
                      }
                    : [],
                )}
            />
          ) : (
            <CreatePanel
              title="New worktree"
              canSubmit={canCreate}
              submitting={false}
              submitLabel="Use this worktree"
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
                  onNameChange={setBranchName}
                  onEnter={submit}
                  baseBranch={baseBranch}
                  onBaseBranchChange={setPickedBase}
                  branches={branches}
                  error={isTaken ? "There's a branch with that name." : null}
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
                  onChange={(v) => setBranchName(v ?? "")}
                  placeholder="Select a branch"
                  options={availableBranches.map((b) => b.name)}
                />
              )}
            </CreatePanel>
          )
        }
      >
        <PickerTrigger
          icon={newWorktree ? FolderPlus : FolderGit2}
          label="Worktree"
          name={label}
        />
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
