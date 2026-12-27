import type { ListedProject } from "@ai-leash/core/remote";
import type { FinishConfirmation } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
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
import { type FormEvent, useState } from "react";
import FinishTaskDialog from "../board/FinishTaskDialog";
import { DeleteThreadDialog } from "../panels/dialogs";
import { type PanelRow, PanelRows } from "../panels/PanelRows";
import { isRunning, type OpenThread, openThreadTitle } from "./openThread";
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
  // Null closes the one that's open.
  onSheetChange: (sheet: ThreadActionSheet | null) => void;
}

const NO_PROJECTS: ListedProject[] = [];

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
  // Only the title is shown, and that has neither.
  const { title } = openThreadTitle(thread, NO_PROJECTS, 0);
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
      <BottomSheet {...sheetProps("menu")} label="Thread options" height="hug">
        {thread && (
          <Menu thread={thread} onSheetChange={onSheetChange} {...actions} />
        )}
      </BottomSheet>
      <BottomSheet
        {...sheetProps("rename")}
        label="Rename thread"
        purpose="form"
        height="hug"
      >
        {thread && shown === "rename" && (
          <RenameForm
            title={title}
            isWorking={isWorking}
            error={error}
            onRename={(next) => onRename?.(next)}
          />
        )}
      </BottomSheet>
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
  return (
    <VStack gap={4}>
      <Text type="label" maxLines={2}>
        {openThreadTitle(thread, NO_PROJECTS, 0).title}
      </Text>
      {rows.length > 0 && (
        <PanelRows
          label="Thread options"
          isInset={false}
          rows={rows.map(({ run: _, ...row }) => ({
            ...row,
            isDisabled: row.isDisabled || isWorking,
          }))}
          onActivate={(id) => rows.find((row) => row.id === id)?.run()}
        />
      )}
      {reason && (
        <Text type="supporting" color="secondary">
          {reason}
        </Text>
      )}
      {rows.length === 0 && !reason && (
        <Text type="supporting" color="secondary">
          There's nothing to change here.
        </Text>
      )}
    </VStack>
  );
}

function rowsFor(
  thread: OpenThread,
  handlers: ThreadActionHandlers,
  open: (sheet: ThreadActionSheet) => void,
): (PanelRow & { run: () => void })[] {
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
  const { onDoneChange, onForgetLimit, onDelete } = handlers;
  const hasLimit =
    thread.kind === "sub-agent" && !isBusy && !!thread.subAgent.limitResetsAt;
  const afterTurn = {
    isDisabled: isBusy,
    description: isBusy ? "Once the agent has finished this turn" : undefined,
  };
  const icon = (which: typeof Check) => <Icon icon={which} color="secondary" />;
  const rows = [
    !isBoard &&
      !isSubAgent &&
      onRename && {
        id: "rename",
        label: "Rename",
        startContent: icon(Pencil),
        run: () => open("rename"),
      },
    listed &&
      onOpenSideThread && {
        id: "side-thread",
        label: "New side thread",
        startContent: icon(MessagesSquare),
        run: onOpenSideThread,
      },
    !isSubAgent &&
      onChangeAgent && {
        id: "agent",
        label: "Change agent or model",
        startContent: icon(Bot),
        run: onChangeAgent,
      },
    !isSubAgent &&
      onCompact && {
        id: "compact",
        label: "Compact",
        startContent: icon(FoldVertical),
        run: onCompact,
        ...afterTurn,
      },
    !isSubAgent &&
      onClear && {
        id: "clear",
        label: "Clear history",
        startContent: icon(Eraser),
        run: () => open("clear"),
        ...afterTurn,
      },
    listed &&
      !isBoard &&
      onDoneChange && {
        id: "done",
        label: isDone ? "Mark as not done" : "Mark as done",
        startContent: icon(isDone ? Undo2 : Check),
        run: () => onDoneChange(!isDone),
      },
    hasLimit &&
      onForgetLimit && {
        id: "forget-limit",
        label: "Dismiss its usage limit",
        description: "For one that doesn't have to go on",
        startContent: icon(CircleSlash),
        run: onForgetLimit,
      },
    !isBoard &&
      onDelete && {
        id: "delete",
        label: `Delete ${nounOf(thread)}`,
        startContent: <Icon icon={Trash2} color="error" />,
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
    <VStack
      as="form"
      gap={4}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (name && !isWorking) onRename(name);
      }}
    >
      <Text type="label">Rename thread</Text>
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
        size="lg"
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
    </VStack>
  );
}
