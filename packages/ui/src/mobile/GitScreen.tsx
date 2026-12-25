import type { HostWorktree } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import type { GitBranch } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { VStack } from "@astryxdesign/core/Stack";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  CircleArrowUp,
  FolderX,
  Plus,
  RotateCw,
  Search,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { baseBranchOf } from "../composer/checkout/baseBranch";
import { useAsyncAction } from "../composer/checkout/useAsyncAction";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { AccessLine } from "./AccessLine";
import { BranchForm, BranchRows } from "./BranchForm";
import {
  BRANCH_PAGE_TITLES,
  type BranchPage,
  type BranchPick,
  isBranchPage,
} from "./branchPages";
import { ConnectionBanner } from "./ConnectionBanner";
import { worktreeName } from "./checkoutPick";
import type { MobileConnection } from "./computers";
import { type GitSheet, gitTitle } from "./gitTool";
import { MobileScreen } from "./MobileScreen";
import { PhoneNote, RadioRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import { useLastShown } from "./useLastShown";

/** Resolves with why git refuses, which `isForced` gets past, or with null once
 * it's gone. */
type Delete = (name: string, isForced: boolean) => Promise<string | null>;

export interface GitScreenProps {
  connection: MobileConnection;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  // Why this computer has nothing to show here at all.
  cannotOpen?: string;
  // Why they can only be looked at.
  cannotChange?: string;
  // Both undefined until they're known, and null when git doesn't know the
  // folder. The one checked out comes first.
  branches: readonly GitBranch[] | null | undefined;
  worktrees: readonly HostWorktree[] | null | undefined;
  // A project's worktrees are here too. A thread stays in its own.
  hasWorktrees: boolean;
  // Why there are none, or none newer.
  error: string | null;
  onReload: () => void;
  isReloading: boolean;
  // Each rejects with why it wasn't done. `base`: the branch is new, and made
  // off that.
  onSwitch: (branch: string, base: string | null) => Promise<void>;
  onCreateWorktree: (branch: string, base: string | null) => Promise<void>;
  onDeleteBranch: Delete;
  // By its path.
  onDeleteWorktree: Delete;
  // Has a new thread work there. Left out where none can be started.
  onUseWorktree?: (worktree: HostWorktree) => void;
  // A name no branch has.
  suggestBranch: () => string;
  sheet: GitSheet | null;
  onSheetChange: OnSheetChange<GitSheet>;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

const styles = stylex.create({
  search: { paddingBlockEnd: spacingVars["--spacing-2"] },
});

const PARTS = ["branches", "worktrees"] as const;
type Part = (typeof PARTS)[number];

const whereOf = (worktree: HostWorktree) => worktreeName(worktree).name;

// What's checked out, to switch, and a project's worktrees: the desktop's
// branch and worktree pickers under its message box.
export function GitScreen({
  connection,
  subtitle,
  cannotOpen,
  cannotChange,
  branches,
  worktrees,
  hasWorktrees,
  error,
  onReload,
  isReloading,
  onSwitch,
  onCreateWorktree,
  onDeleteBranch,
  onDeleteWorktree,
  onUseWorktree,
  suggestBranch,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
}: GitScreenProps) {
  const [shownPart, setPart] = useState<Part>("branches");
  const part = hasWorktrees ? shownPart : "branches";
  // What the dialog is about, by its name or path.
  const [deleting, setDeleting] = useState<{ part: Part; id: string } | null>(
    null,
  );
  const askDelete = (id: string) => {
    setDeleting({ part, id });
    onSheetChange("delete");
  };
  const close = () => onSheetChange(null, true);
  const isNewOpen = sheet === "new" || isBranchPage(sheet);
  const newPage = useLastShown(isNewOpen ? sheet : null);

  let body: ReactNode;
  if (cannotOpen) {
    body = (
      <PanelEmptyState
        icon={CircleArrowUp}
        title="No branches to show"
        description={cannotOpen}
      />
    );
  } else if (branches === null || worktrees === null) {
    body = (
      <PanelEmptyState
        icon={FolderX}
        title="Not a git repository"
        description="This folder isn't tracked by git, so it has no branches."
      />
    );
  } else if (branches && worktrees) {
    const shared = { worktrees, cannotChange, onDelete: askDelete };
    body =
      part === "branches" ? (
        <Branches {...shared} branches={branches} onSwitch={onSwitch} />
      ) : (
        <Worktrees {...shared} onUse={onUseWorktree} />
      );
  } else if (error) {
    body = (
      <PanelErrorState
        title="Couldn't load the branches"
        error={error}
        onRetry={onReload}
      />
    );
  } else if (connection.phase !== "offline") {
    body = <PanelSkeletonRows />;
  }
  const isThere = Boolean(!cannotOpen && branches && worktrees);
  const newLabel = part === "branches" ? "New branch" : "New worktree";
  return (
    <MobileScreen
      title={gitTitle(hasWorktrees)}
      subtitle={subtitle}
      onBack={onBack}
      padding={0}
      end={
        !cannotOpen && (
          <IconButton
            variant="ghost"
            size="lg"
            label="Refresh"
            icon={<Icon icon={RotateCw} size="lg" />}
            isLoading={isReloading}
            onClick={onReload}
          />
        )
      }
      footer={
        isThere &&
        (cannotChange ? (
          <AccessLine
            reason={cannotChange}
            isOpen={sheet === "access"}
            onOpenChange={(isOpen) =>
              isOpen ? onSheetChange("access") : close()
            }
          />
        ) : (
          <Button
            variant="secondary"
            size="lg"
            width="100%"
            label={`${newLabel}…`}
            icon={<Icon icon={Plus} size="md" />}
            // It has to be made off one.
            isDisabled={!branches?.length}
            onClick={() => onSheetChange("new")}
          />
        ))
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {isThere && error && (
        <Banner
          status="warning"
          container="section"
          collapsible={false}
          title="This may be out of date"
          description={error}
        />
      )}
      {isThere && hasWorktrees && (
        <TabList
          size="lg"
          layout="fill"
          hasDivider
          value={part}
          onChange={(next) =>
            setPart(PARTS.find((p) => p === next) ?? "branches")
          }
        >
          <Tab value="branches" label="Branches" />
          <Tab value="worktrees" label="Worktrees" />
        </TabList>
      )}
      {body}
      {branches && worktrees && !cannotChange && (
        <>
          <PhoneSheet
            isOpen={isNewOpen}
            onClose={close}
            title={
              isBranchPage(newPage) ? BRANCH_PAGE_TITLES[newPage] : newLabel
            }
            onBack={
              isBranchPage(newPage) ? () => onSheetChange(null) : undefined
            }
            isForm={!isBranchPage(newPage)}
          >
            {/* It begins anew each time. */}
            {isNewOpen && (
              <NewBranch
                key={part}
                page={isBranchPage(sheet) ? sheet : null}
                onOpenPage={onSheetChange}
                onLeavePage={() => onSheetChange(null)}
                branches={branches}
                worktrees={worktrees}
                isWorktree={part === "worktrees"}
                suggestBranch={suggestBranch}
                onCreate={part === "branches" ? onSwitch : onCreateWorktree}
                onDone={close}
              />
            )}
          </PhoneSheet>
          {deleting && (
            <DeleteDialog
              key={`${deleting.part} ${deleting.id}`}
              isOpen={sheet === "delete"}
              name={
                deleting.part === "branches"
                  ? deleting.id
                  : folderName(deleting.id)
              }
              onDelete={(isForced) =>
                (deleting.part === "branches"
                  ? onDeleteBranch
                  : onDeleteWorktree)(deleting.id, isForced)
              }
              onClose={() => {
                setDeleting(null);
                if (sheet === "delete") close();
              }}
            />
          )}
        </>
      )}
    </MobileScreen>
  );
}

interface PartProps {
  worktrees: readonly HostWorktree[];
  cannotChange: string | undefined;
  onDelete: (id: string) => void;
}

function SearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <VStack padding={4} xstyle={styles.search}>
      <TextInput
        label={label}
        isLabelHidden
        width="100%"
        placeholder={label}
        startIcon={<Icon icon={Search} size="md" />}
        hasClear
        value={value}
        onChange={onChange}
      />
    </VStack>
  );
}

const matches = (query: string, ...texts: (string | null)[]) =>
  texts.join(" ").toLowerCase().includes(query.trim().toLowerCase());

const Nothing = ({ hasSome }: { hasSome: boolean }) => (
  <PhoneNote>{hasSome ? "No matches." : "Nothing here yet."}</PhoneNote>
);

// Always there: a finger has nothing to hover with.
function DeleteButton({
  name,
  onClick,
}: {
  name: string;
  onClick: () => void;
}) {
  return (
    <IconButton
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label={`Delete ${name}`}
      icon={<Icon icon={Trash2} size="lg" color="secondary" />}
      onClick={(e) => {
        // Not also the row's own.
        e.stopPropagation();
        onClick();
      }}
    />
  );
}

function Branches({
  branches,
  worktrees,
  cannotChange,
  onSwitch,
  onDelete,
}: PartProps &
  Pick<GitScreenProps, "onSwitch"> & { branches: readonly GitBranch[] }) {
  const [query, setQuery] = useState("");
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const { pending, error, run, clearError } = useAsyncAction();
  const current = branches.find((b) => b.isCurrent)?.name;
  const found = branches.filter((b) => matches(query, b.name));
  // Git has a branch checked out in one place only.
  const elsewhere = new Map(
    worktrees.flatMap((w) =>
      w.branch && w.branch !== current ? [[w.branch, whereOf(w)]] : [],
    ),
  );
  return (
    <>
      <SearchField label="Search branches" value={query} onChange={setQuery} />
      {error && (
        <Banner
          status="error"
          collapsible={false}
          title="Couldn't switch branch"
          description={error}
          isDismissable
          onDismiss={clearError}
        />
      )}
      {found.length === 0 && <Nothing hasSome={branches.length > 0} />}
      <RadioRows
        label="Branches"
        value={current}
        rows={found.map(({ name, isCurrent }) => {
          const where = elsewhere.get(name);
          const canDelete = !cannotChange && !isCurrent && !where;
          return {
            value: name,
            name,
            description: where && `Checked out in ${where}`,
            isDisabled: where !== undefined || pending,
            endContent:
              pending && name === switchingTo ? (
                <Spinner size="sm" aria-label="Switching" />
              ) : (
                canDelete && (
                  <DeleteButton name={name} onClick={() => onDelete(name)} />
                )
              ),
          };
        })}
        onChange={(name) => {
          if (cannotChange || pending || name === current) return;
          setSwitchingTo(name);
          void run(() => onSwitch(name, null));
        }}
      />
    </>
  );
}

function Worktrees({
  worktrees,
  cannotChange,
  onDelete,
  onUse,
}: PartProps & { onUse: GitScreenProps["onUseWorktree"] }) {
  const [query, setQuery] = useState("");
  const found = worktrees.filter((w) => matches(query, whereOf(w), w.branch));
  return (
    <>
      <SearchField label="Search worktrees" value={query} onChange={setQuery} />
      {onUse && <PhoneNote>Tap one to start a thread there.</PhoneNote>}
      {found.length === 0 && <Nothing hasSome={worktrees.length > 0} />}
      <RadioRows
        label="Worktrees"
        value={worktrees.find((w) => w.isCurrent)?.path}
        rows={found.map((worktree) => {
          const { path, branch, isPrimary, isCurrent } = worktree;
          const name = whereOf(worktree);
          return {
            value: path,
            name,
            description: branch ?? "No branch",
            endContent: !cannotChange && !isPrimary && !isCurrent && (
              <DeleteButton name={name} onClick={() => onDelete(path)} />
            ),
          };
        })}
        onChange={(path) => {
          const worktree = worktrees.find((w) => w.path === path);
          if (worktree) onUse?.(worktree);
        }}
      />
    </>
  );
}

function NewBranch({
  page,
  onOpenPage,
  onLeavePage,
  branches,
  worktrees,
  isWorktree,
  suggestBranch,
  onCreate,
  onDone,
}: {
  // Where one of its branches is picked, in the form's place.
  page: BranchPage | null;
  onOpenPage: (page: BranchPage) => void;
  onLeavePage: () => void;
  branches: readonly GitBranch[];
  worktrees: readonly HostWorktree[];
  isWorktree: boolean;
  suggestBranch: () => string;
  onCreate: (branch: string, base: string | null) => Promise<void>;
  onDone: () => void;
}) {
  const newBranch = (): BranchPick => ({
    branch: isWorktree ? suggestBranch() : "",
    base: baseBranchOf(branches, null),
  });
  const [value, setValue] = useState(newBranch);
  const { pending, error, run, clearError } = useAsyncAction();
  const names = branches.map((b) => b.name);
  const used = new Set(worktrees.map((w) => w.branch));
  const free = isWorktree ? names.filter((name) => !used.has(name)) : [];
  const change = (next: BranchPick) => {
    setValue(next);
    clearError();
  };
  if (page) {
    return (
      <BranchRows
        page={page}
        branches={names}
        free={free}
        value={value}
        onPick={(next) => {
          change(next);
          onLeavePage();
        }}
      />
    );
  }
  return (
    <BranchForm
      branches={names}
      free={free}
      value={value}
      onChange={change}
      onNewBranch={() => change(newBranch())}
      onOpenPage={onOpenPage}
      error={error}
      submitLabel={pending ? "Creating…" : "Create"}
      isWorking={pending}
      onSubmit={async () => {
        const { branch, base } = value;
        if (await run(() => onCreate(branch.trim(), base))) onDone();
      }}
    />
  );
}

// Asks once, and again when git would lose something by it.
function DeleteDialog({
  isOpen,
  name,
  onDelete,
  onClose,
}: {
  isOpen: boolean;
  name: string;
  onDelete: (isForced: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const { pending, error, run } = useAsyncAction();
  let description = "This can't be undone.";
  if (error) description = error;
  else if (refusal !== null)
    // Git's own words end without a full stop.
    description = `${refusal.trim().replace(/[^.!?]$/, "$&.")} Force deleting throws its changes away.`;
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Delete ${name}?`}
      description={description}
      actionLabel={refusal === null ? "Delete" : "Force delete"}
      isActionLoading={pending}
      onAction={() =>
        run(async () => {
          const why = await onDelete(refusal !== null);
          if (why === null) onClose();
          else setRefusal(why);
        })
      }
    />
  );
}
