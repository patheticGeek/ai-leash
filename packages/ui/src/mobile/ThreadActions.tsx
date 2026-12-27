import type { FinishConfirmation } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  AtSign,
  Bot,
  Check,
  CircleSlash,
  Eraser,
  FoldVertical,
  MessagesSquare,
  Pencil,
  Trash2,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import FinishTaskDialog from "../board/FinishTaskDialog";
import { DeleteThreadDialog } from "../panels/dialogs";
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
  // What finishing its task would take away, once the computer has said.
  losesWork: FinishConfirmation | null;
  onConfirmFinish: () => void;
  // Why renaming or finishing it didn't work.
  error: string | null;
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
  const { onConfirmFinish } = actions;
  const title = openThreadTitle(thread);
  // Come back to later, it has nothing to confirm any more.
  const shown = sheet === "finish" && !losesWork && !error ? "menu" : sheet;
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
      <FinishTaskDialog
        pending={shown === "finish" ? losesWork : null}
        error={shown === "finish" ? error : null}
        isWorking={isWorking}
        onConfirm={onConfirmFinish}
        onClose={close}
      />
      {thread && (
        <DeleteThreadDialog
          thread={shown === "delete" ? { title } : null}
          noun={nounOf(thread)}
          isRunning={isRunning(thread)}
          isDeleting={isWorking}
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
  onSheetChange,
  ...handlers
}: ThreadActionsProps &
  Pick<ThreadActionsSheetsProps, "onSheetChange"> & { thread: OpenThread }) {
  const rows = rowsFor(thread, handlers, onSheetChange);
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
