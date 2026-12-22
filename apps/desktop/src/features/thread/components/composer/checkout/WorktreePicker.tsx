import type { GitWorktree } from "@ai-leash/core/types";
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
import { useEffect, useState } from "react";
import { api } from "@/lib/tauriApi";
import { useAsyncAction } from "../../../hooks/useAsyncAction";
import { useGitBranches } from "../../../hooks/useGitBranches";
import { PICKER_WIDTH } from "./BranchPicker";
import { CreatePanel, NewBranchFields } from "./CreatePanel";
import DeletableRow from "./DeletableRow";
import PickerList from "./PickerList";
import PickerTrigger from "./PickerTrigger";
import { randomBranchName } from "./randomBranchName";
import { worktreeLabel } from "./worktreeLabel";

const styles = stylex.create({
  // Same backdrop as `PickerTrigger`, over the transcript fading out under
  // the composer.
  quick: {
    backgroundColor: colorVars["--color-background-surface"],
  },
});

// A generated name for a new branch and the checked-out branch to base it
// on, from the repo's branches listed fresh.
async function quickBranch(
  root: string,
): Promise<{ name: string; base: string | null }> {
  const list = await api.listGitBranches(root);
  return {
    name: randomBranchName(list.map((b) => b.name)),
    base: list.find((b) => b.isCurrent)?.name ?? list[0]?.name ?? null,
  };
}

const LOCKED_TOOLTIP = "The worktree is fixed once the thread has started";

// Which worktree the thread runs in: pick one, create a new one on a
// new or existing branch, or delete one. Only while `editable` (a new
// thread); after that the trigger is disabled.
export default function WorktreePicker({
  worktrees,
  activePath,
  projectRoot,
  label,
  editable,
  onRefresh,
  onSelect,
  onCreate,
  onDelete,
}: {
  worktrees: GitWorktree[];
  activePath: string;
  projectRoot: string;
  label: string;
  editable: boolean;
  onRefresh: () => void;
  onSelect: (path: string, isPrimary: boolean) => void;
  onCreate: (branch: string, baseBranch: string | null) => Promise<void>;
  onDelete: (path: string, force: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [branchName, setBranchName] = useState("");
  const { branches, baseBranch, setBaseBranch } = useGitBranches(
    projectRoot,
    open,
  );
  const create = useAsyncAction();
  const quick = useAsyncAction();
  const showToast = useToast();

  // Worktrees can be added/removed outside the app, so re-list on every open.
  useEffect(() => {
    if (open) onRefresh();
  }, [open, onRefresh]);

  if (!editable) {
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

  // A new branch starts with a generated name, so Create works straight
  // away; type over it (or clear it) to pick your own.
  const suggestName = () => randomBranchName(branches.map((b) => b.name));

  function showCreate() {
    setMode("new");
    setBranchName(suggestName());
    setCreating(true);
  }

  function closePopover(next: boolean) {
    setOpen(next);
    if (!next) showList();
  }

  const canCreate =
    !create.pending &&
    (mode === "new" ? !!branchName.trim() && !!baseBranch : !!branchName);

  // The icon button beside the trigger: a new worktree in one click, on a
  // new branch with the same generated name the create form suggests, off
  // the checked-out branch. Branches are listed fresh, since the popover's
  // list only loads while it's open.
  async function quickCreate() {
    await quick.run(async () => {
      try {
        const { name, base } = await quickBranch(projectRoot);
        await onCreate(name, base);
      } catch (e) {
        showToast({
          type: "error",
          body: `Couldn't create the worktree: ${String(e)}`,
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
              searchPlaceholder="Search worktrees..."
              createLabel="New worktree…"
              onCreate={showCreate}
              rows={worktrees.map((w) => {
                const path = w.isPrimary ? projectRoot : w.path;
                const select = () => {
                  onSelect(path, w.isPrimary);
                  closePopover(false);
                };
                return {
                  key: w.path,
                  searchText: `${worktreeLabel(w)} ${w.branch ?? ""}`,
                  isCurrent: path === activePath,
                  onSelect: select,
                  render: (row) => (
                    <DeletableRow
                      {...row}
                      label={worktreeLabel(w)}
                      description={w.branch ?? undefined}
                      active={path === activePath}
                      deletable={!w.isPrimary && path !== activePath}
                      onSelect={select}
                      onDelete={(force) => onDelete(w.path, force)}
                    />
                  ),
                };
              })}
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
                  setBranchName(next === "new" ? suggestName() : "");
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
                  onBaseBranchChange={setBaseBranch}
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
