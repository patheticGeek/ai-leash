import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  AtSign,
  Bot,
  BrushCleaning,
  Check,
  CircleSlash,
  Eraser,
  FoldVertical,
  ListChecks,
  MessagesSquare,
  Pencil,
  Trash2,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import CleanupDialog from "../board/CleanupDialog";
import type { UnfinishedWork } from "../board/FinishTaskDialog";
import { DeleteThreadDialog } from "../panels/dialogs";
import { FinishTaskSheet } from "./FinishTaskSheet";
import { type FinishTasksProps, FinishTasksSheet } from "./FinishTasksSheet";
import { type LinkedTasksProps, LinkedTasksSheet } from "./LinkedTasksSheet";
import { isRunning, type OpenThread, openThreadTitle } from "./openThread";
import { PhoneDivider, PhoneNote, type PhoneRow, PhoneRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet, SheetForm } from "./PhoneSheet";
import type { ThreadActionSheet } from "./threadActionSheets";

/** What each row does. Left out, it isn't there. Which of them a thread has at
 * all is up to `ThreadActions`. */
export interface ThreadActionHandlers {
  onRename?: (title: string) => void;
  onOpenSideThread?: () => void;
  // Opens the list of every agent's models.
  onChangeAgent?: () => void;
  onClear?: () => void;
  onCompact?: () => void;
  onDoneChange?: (isDone: boolean) => void;
  // Not from its own screen: it can't mention itself.
  onMention?: () => void;
  // A sub-agent's: the thread won't have it go on.
  onForgetLimit?: () => void;
  // A sub-agent, too.
  onDelete?: () => void;
}

export interface ThreadActionsProps extends ThreadActionHandlers {
  // Why some of them, or all, are left out.
  reason?: string;
  // The computer is at one of them.
  isWorking: boolean;
  // What finishing it would take away or leave behind, once the computer has
  // said.
  losesWork: UnfinishedWork | null;
  onConfirmFinish: () => void;
  // Has its agent clean up, also instead of finishing or deleting it. Left out:
  // this phone can't write to it.
  onCleanUp?: () => void;
  // What becomes of a worktree that wasn't made for it, when that's asked.
  onPickWorktree?: (isRemoved: boolean, isEveryTime: boolean) => void;
  // Why renaming or finishing it didn't work.
  error: string | null;
  // The tasks it works on. Left out, it can't be linked to any.
  linkedTasks?: LinkedTasksProps;
  // Those that can be finished with it, once it's marked done.
  finishTasks?: Omit<FinishTasksProps, "isWorking" | "error">;
}

export interface ThreadActionsSheetsProps extends ThreadActionsProps {
  thread: OpenThread | null;
  // Any other one isn't these'.
  sheet: string | null;
  onSheetChange: OnSheetChange<ThreadActionSheet>;
}

const nounOf = (open: OpenThread) =>
  open.kind === "sub-agent"
    ? "sub-agent"
    : open.thread.mainThreadId === undefined
      ? "thread"
      : "side thread";

// What can be done to a thread itself, from its row or its own screen: the
// desktop's row menu and commands, with its words and its confirmations. What
// can't be undone is asked about first, as a finger slips.
export function ThreadActionsSheets({
  thread,
  sheet,
  onSheetChange,
  ...actions
}: ThreadActionsSheetsProps) {
  const { isWorking, losesWork, error, onRename, onClear, onDelete } = actions;
  const { onConfirmFinish, onCleanUp, onPickWorktree } = actions;
  const { linkedTasks, finishTasks } = actions;
  const title = openThreadTitle(thread);
  const needsCleanup = thread?.kind === "thread" && thread.thread.needsCleanup;
  // Come back to later, it has nothing to confirm any more.
  const hasNothing =
    (sheet === "finish" && !losesWork && !error) ||
    (sheet === "finish-tasks" && !finishTasks?.asked) ||
    (sheet === "linked-tasks" && !linkedTasks) ||
    (sheet === "cleanup" && !(needsCleanup && onCleanUp));
  const shown = hasNothing ? "menu" : sheet;
  const sheetProps = (name: ThreadActionSheet) => ({
    isOpen: thread !== null && shown === name,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen && shown === name) onSheetChange(null);
    },
  });
  const close = () => onSheetChange(null);
  return (
    <>
      {thread && (
        <PhoneSheet isOpen={shown === "menu"} onClose={close} title={title}>
          <Menu thread={thread} onSheetChange={onSheetChange} {...actions} />
        </PhoneSheet>
      )}
      <PhoneSheet
        isOpen={thread !== null && shown === "rename"}
        onClose={close}
        title="Rename thread"
        isForm
      >
        {thread && shown === "rename" && (
          <RenameForm
            title={title}
            isWorking={isWorking}
            error={error}
            onRename={(next) => onRename?.(next)}
          />
        )}
      </PhoneSheet>
      {thread && (
        <AlertDialog
          {...sheetProps("clear")}
          title="Clear this thread's history?"
          description={`Everything said in “${title}” and by its sub-agents will be deleted for good. The thread itself stays.`}
          actionLabel="Clear"
          isActionLoading={isWorking}
          onAction={() => onClear?.()}
        />
      )}
      <FinishTaskSheet
        pending={shown === "finish" ? losesWork : null}
        error={shown === "finish" ? error : null}
        isWorking={isWorking}
        onConfirm={onConfirmFinish}
        onCleanUp={onCleanUp}
        onPickWorktree={onPickWorktree}
        onClose={close}
      />
      {onCleanUp && (
        <CleanupDialog
          isOpen={shown === "cleanup"}
          isWorking={isWorking}
          error={error}
          onCleanUp={onCleanUp}
          onClose={close}
        />
      )}
      {finishTasks && (
        <FinishTasksSheet
          {...finishTasks}
          isOpen={thread !== null && shown === "finish-tasks"}
          onClose={close}
          isWorking={isWorking}
          error={error}
        />
      )}
      {thread?.kind === "thread" && linkedTasks && (
        <LinkedTasksSheet
          {...linkedTasks}
          isOpen={shown === "linked-tasks"}
          onClose={close}
          linked={thread.thread.linkedTasks ?? []}
        />
      )}
      {thread && (
        <DeleteThreadDialog
          thread={shown === "delete" ? { title } : null}
          noun={nounOf(thread)}
          isRunning={isRunning(thread)}
          isDeleting={isWorking}
          needsCleanup={needsCleanup}
          onCleanUp={onCleanUp}
          error={error}
          onCancel={close}
          onConfirm={() => onDelete?.()}
        />
      )}
    </>
  );
}

function Menu({
  thread,
  reason,
  isWorking,
  linkedTasks,
  onCleanUp,
  onSheetChange,
  ...handlers
}: ThreadActionsProps &
  Pick<ThreadActionsSheetsProps, "onSheetChange"> & { thread: OpenThread }) {
  const rows = rowsFor(
    thread,
    handlers,
    { canLink: !!linkedTasks, canCleanUp: !!onCleanUp },
    onSheetChange,
  );
  const isLast = ({ id }: PhoneRow) => id === "delete";
  const list = (label: string, shown: typeof rows) =>
    shown.length > 0 && (
      <PhoneRows
        label={label}
        rows={shown.map(({ run: _, ...row }) => ({
          ...row,
          isDisabled: row.isDisabled || isWorking,
        }))}
        onActivate={(id) => rows.find((row) => row.id === id)?.run()}
      />
    );
  const others = rows.filter((row) => !isLast(row));
  return (
    <>
      {list("Thread options", others)}
      {others.length > 0 && rows.length > others.length && <PhoneDivider />}
      {list("Delete", rows.filter(isLast))}
      {(reason || rows.length === 0) && (
        <PhoneNote>{reason ?? "There's nothing to change here."}</PhoneNote>
      )}
    </>
  );
}

function rowsFor(
  thread: OpenThread,
  handlers: ThreadActionHandlers,
  { canLink, canCleanUp }: { canLink: boolean; canCleanUp: boolean },
  open: (sheet: ThreadActionSheet) => void,
): (PhoneRow & { run: () => void })[] {
  const isSubAgent = thread.kind === "sub-agent";
  // A side thread is in no list.
  const listed =
    thread.kind === "thread" && thread.thread.mainThreadId === undefined
      ? thread.thread
      : null;
  // The board's, which is the project's own.
  const isBoard = listed?.isBoard === true;
  const isDone = listed?.isDone === true;
  const isBusy = isRunning(thread);
  const { onRename, onOpenSideThread, onChangeAgent, onClear, onCompact } =
    handlers;
  const { onDoneChange, onMention, onForgetLimit, onDelete } = handlers;
  const hasLimit =
    thread.kind === "sub-agent" && !isBusy && !!thread.subAgent.limitResetsAt;
  const afterTurn = {
    isDisabled: isBusy,
    description: isBusy ? "Once the agent has finished this turn" : undefined,
  };
  // In the desktop's order, and before Delete what it has as commands.
  const rows = [
    listed &&
      !isBoard &&
      onDoneChange && {
        id: "done",
        label: isDone ? "Mark as not done" : "Mark as done",
        icon: isDone ? Undo2 : Check,
        run: () => onDoneChange(!isDone),
      },
    listed &&
      onMention && {
        id: "mention",
        label: "Mention in thread",
        icon: AtSign,
        run: onMention,
      },
    listed &&
      !isBoard &&
      canLink && {
        id: "linked-tasks",
        label: "Linked tasks…",
        value: listed.linkedTasks?.length
          ? `${listed.linkedTasks.length}`
          : undefined,
        icon: ListChecks,
        run: () => open("linked-tasks"),
      },
    listed?.needsCleanup &&
      canCleanUp && {
        id: "cleanup",
        label: "Cleanup…",
        icon: BrushCleaning,
        run: () => open("cleanup"),
      },
    !isBoard &&
      !isSubAgent &&
      onRename && {
        id: "rename",
        label: "Rename",
        icon: Pencil,
        run: () => open("rename"),
      },
    listed &&
      onOpenSideThread && {
        id: "side-thread",
        label: "New side thread",
        icon: MessagesSquare,
        run: onOpenSideThread,
      },
    !isSubAgent &&
      onChangeAgent && {
        id: "agent",
        label: "Change agent or model",
        icon: Bot,
        run: onChangeAgent,
      },
    !isSubAgent &&
      onCompact && {
        id: "compact",
        label: "Compact",
        icon: FoldVertical,
        run: onCompact,
        ...afterTurn,
      },
    !isSubAgent &&
      onClear && {
        id: "clear",
        label: "Clear history",
        icon: Eraser,
        run: () => open("clear"),
        ...afterTurn,
      },
    hasLimit &&
      onForgetLimit && {
        id: "forget-limit",
        label: "Dismiss its usage limit",
        description: "For one that doesn't have to go on",
        icon: CircleSlash,
        run: onForgetLimit,
      },
    !isBoard &&
      onDelete && {
        id: "delete",
        label: `Delete ${nounOf(thread)}`,
        icon: Trash2,
        isDestructive: true,
        run: () => open("delete"),
        isDisabled: isSubAgent && isBusy,
        description: isSubAgent && isBusy ? "Once it has finished" : undefined,
      },
  ];
  return rows.filter((row) => !!row);
}

function RenameForm({
  title: initial,
  isWorking,
  error,
  onRename,
}: {
  title: string;
  isWorking: boolean;
  error: string | null;
  onRename: (title: string) => void;
}) {
  const [title, setTitle] = useState(initial);
  const name = title.trim();
  return (
    <SheetForm
      onSubmit={() => {
        if (name && !isWorking) onRename(name);
      }}
    >
      {error && (
        <Banner
          status="error"
          collapsible={false}
          title="Not renamed"
          description={error}
        />
      )}
      <TextInput
        label="Name"
        isLabelHidden
        width="100%"
        hasAutoFocus
        value={title}
        onChange={setTitle}
      />
      <Button
        type="submit"
        variant="primary"
        size="lg"
        label="Rename"
        isDisabled={!name}
        isLoading={isWorking}
      />
    </SheetForm>
  );
}
