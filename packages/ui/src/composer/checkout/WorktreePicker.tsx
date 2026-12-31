import type { GitBranch, GitWorktree, NewWorktree } from "@ai-leash/core/types";
import type { FixedWorktree } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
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
import PickerList, { type PickerRow } from "./PickerList";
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
  // Why it can't be changed, which the disabled trigger says. Null: it can.
  fixed: FixedWorktree | null;
  // The thread moves at once, and a new worktree is made at once. Otherwise
  // it's only chosen, for a thread that starts later.
  isStarted: boolean;
  // Worktrees and branches can be added or removed outside the app, so list
  // them again.
  onOpen: () => void;
  // Rejects with the reason when it can't, as the next one.
  onSelect: (path: string, isPrimary: boolean) => void | Promise<void>;
  // A new worktree. `baseBranch` null: it gets `branch`, which exists, rather
  // than making it.
  onCreate: (branch: string, baseBranch: string | null) => void | Promise<void>;
  // Rejects with git's reason when it can't.
  onDelete: (path: string, isForced: boolean) => Promise<void>;
  // A new worktree in one click, on a new branch with a generated
  // name, off the checked-out one.
  onQuickCreate: () => Promise<void>;
  // A generated name for a new branch, so Create works straight away.
  suggestBranchName: () => string;
}

// Which worktree the thread works in: pick one, have a new one on a new or
// existing branch, or delete one.
export default function WorktreePicker({
  worktrees,
  activePath,
  projectRoot,
  newWorktree = null,
  branches,
  fixed,
  isStarted,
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
  const action = useAsyncAction();
  const quick = useAsyncAction();
  const showToast = useToast();

  const pathOf = (w: GitWorktree) => (w.isPrimary ? projectRoot : w.path);
  const active = newWorktree
    ? undefined
    : worktrees.find((w) => pathOf(w) === activePath);
  // One that was made just now may not be listed yet.
  const isPrimary = activePath === projectRoot;
  const current = worktreeLabel(active ?? { path: activePath, isPrimary });
  const label = newWorktree ? "New worktree" : current;

  // A turn began while it was open.
  if (fixed && open) setOpen(false);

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

  const quickNew = (
    <IconButton
      variant="ghost"
      size="sm"
      label="New worktree"
      tooltip={fixed?.why ?? "New worktree on a new branch"}
      icon={<FolderPlus size={14} />}
      isLoading={quick.pending}
      isDisabled={quick.pending || fixed !== null}
      onClick={() => void quickCreate()}
      xstyle={styles.quick}
    />
  );
  if (fixed) {
    return (
      <HStack gap={1} align="center">
        <PickerTrigger
          icon={FolderGit2}
          label="Worktree"
          name={label}
          isDisabled
          tooltip={fixed.why}
        />
        {fixed.isForNow && quickNew}
      </HStack>
    );
  }

  // A branch already checked out in another worktree can't be attached to
  // a new one too — git refuses ("already checked out").
  const usedBranches = new Set(worktrees.flatMap((w) => w.branch ?? []));
  const availableBranches = branches.filter((b) => !usedBranches.has(b.name));

  function showList() {
    setCreating(false);
    action.clearError();
    setBranchName("");
  }

  // With the one that's chosen, to change it.
  function showCreate() {
    action.clearError();
    setMode(newWorktree && !newWorktree.base ? "existing" : "new");
    setBranchName(newWorktree?.branch ?? suggestBranchName());
    setPickedBase(newWorktree?.base ?? null);
    setCreating(true);
  }

  function closePopover(next: boolean) {
    setOpen(next);
    showList();
    if (next) onOpen();
  }

  // Git would only say so once the thread starts.
  const isTaken =
    mode === "new" && branches.some((b) => b.name === branchName.trim());
  const canCreate =
    !isTaken &&
    !action.pending &&
    (mode === "new" ? !!branchName.trim() && !!baseBranch : !!branchName);

  async function pick(w: GitWorktree) {
    const isPicked = await action.run(async () => {
      await onSelect(pathOf(w), w.isPrimary ?? false);
    });
    if (isPicked) closePopover(false);
  }

  async function submit() {
    if (!canCreate) return;
    const isMade = await action.run(async () => {
      await onCreate(branchName.trim(), mode === "new" ? baseBranch : null);
    });
    if (isMade) closePopover(false);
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
                .map(
                  (w): PickerRow => ({
                    id: w.path,
                    label: worktreeLabel(w),
                    description: w.branch,
                    searchText: `${worktreeLabel(w)} ${w.branch ?? ""}`,
                    isCurrent: w === active,
                    isDisabled: action.pending,
                    onSelect: () => void pick(w),
                    onDelete:
                      w.isPrimary || w === active
                        ? undefined
                        : (isForced: boolean) => onDelete(w.path, isForced),
                  }),
                )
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
              footer={
                action.error && (
                  <Banner
                    status="error"
                    collapsible={false}
                    title="Couldn't switch worktree"
                    description={action.error}
                  />
                )
              }
            />
          ) : (
            <CreatePanel
              title="New worktree"
              canSubmit={canCreate}
              submitting={action.pending}
              submitLabel={isStarted ? "Create" : "Use this worktree"}
              onBack={showList}
              onSubmit={() => void submit()}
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
                  action.clearError();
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
                    action.clearError();
                  }}
                  onEnter={() => void submit()}
                  baseBranch={baseBranch}
                  onBaseBranchChange={setPickedBase}
                  branches={branches}
                  error={
                    isTaken ? "There's a branch with that name." : action.error
                  }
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
              {mode === "existing" && action.error && (
                <Banner
                  status="error"
                  collapsible={false}
                  title="Couldn't create the worktree"
                  description={action.error}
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
      {quickNew}
    </HStack>
  );
}
