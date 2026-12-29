import type { Thread } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
  VStack,
} from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { type FormEvent, useState } from "react";
import { cleanUpLabel } from "../board/cleanupText";

// The small dialogs a tab or a nav row opens. Each holds only its own draft;
// the app says when it's open and does the work.

export interface DeleteThreadDialogProps {
  // The thread to delete; null closes it.
  thread: Pick<Thread, "title"> | null;
  // What kind of thread it is, where that isn't plain.
  noun?: string;
  // Something is running in it, which is stopped first.
  isRunning: boolean;
  isDeleting: boolean;
  // It has something to clean up, which nobody is told of once it's gone.
  needsCleanup?: boolean;
  // Has its agent clean up instead. Left out: it can't be asked.
  onCleanUp?: () => void;
  // Why the agent couldn't be asked.
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

// Confirms a delete before it happens: deleting drops the whole transcript
// and every sub-agent it spawned, with no undo.
export function DeleteThreadDialog({
  thread,
  noun = "thread",
  isRunning,
  isDeleting,
  needsCleanup = false,
  onCleanUp,
  error,
  onCancel,
  onConfirm,
}: DeleteThreadDialogProps) {
  return (
    // Not `AlertDialog`: that one always focuses Cancel, and this confirm
    // focuses Delete on open (Dialog honours `data-autofocus`), unless there's
    // something to clean up first.
    <Dialog
      isOpen={thread !== null}
      role="alertdialog"
      width={needsCleanup ? 520 : 384}
      maxHeight="85dvh"
      onOpenChange={(isOpen) => {
        if (!isOpen && !isDeleting) onCancel();
      }}
    >
      <Layout
        header={
          <DialogHeader
            title={`Delete ${noun}?`}
            subtitle={
              <>
                “{thread?.title ?? "Untitled"}” and any sub-agents it spawned
                will be deleted for good.
                {isRunning && " It's still running and will be stopped first."}
              </>
            }
            hasDivider={false}
          />
        }
        content={
          needsCleanup ? (
            <LayoutContent>
              <VStack gap={3}>
                {error && (
                  <Banner
                    status="error"
                    collapsible={false}
                    title="That didn't work"
                    description={error}
                  />
                )}
                <Text>
                  It left something to clean up. Once it's deleted, nothing
                  reminds you of that.
                </Text>
              </VStack>
            </LayoutContent>
          ) : undefined
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end" wrap="wrap">
              <Button
                variant="ghost"
                label="Cancel"
                data-autofocus={(needsCleanup && !onCleanUp) || undefined}
                isDisabled={isDeleting}
                onClick={onCancel}
              />
              <Button
                variant="destructive"
                label={
                  isDeleting
                    ? "Deleting…"
                    : needsCleanup
                      ? "Delete anyway"
                      : "Delete"
                }
                isDisabled={isDeleting}
                onClick={onConfirm}
                data-autofocus={!needsCleanup || undefined}
              />
              {needsCleanup && onCleanUp && (
                <Button
                  variant="primary"
                  label={cleanUpLabel()}
                  isDisabled={isDeleting}
                  onClick={onCleanUp}
                  data-autofocus
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

export interface RemoveProjectDialogProps {
  // The project to remove, and how many threads go with it; null closes it.
  project: { name: string; threadCount: number } | null;
  isRemoving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

// Confirms "Remove project": the project's board and every thread in it go,
// with no undo. The folder itself is left alone.
export function RemoveProjectDialog({
  project,
  isRemoving,
  onCancel,
  onConfirm,
}: RemoveProjectDialogProps) {
  const count = project?.threadCount ?? 0;
  const threads =
    count === 0
      ? ""
      : ` and its ${count === 1 ? "thread" : `${count} threads`}`;
  return (
    <AlertDialog
      isOpen={project !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen && !isRemoving) onCancel();
      }}
      title="Remove project?"
      description={`“${project?.name ?? ""}” will be removed from AI Leash, and its board${threads} will be deleted for good. Files on disk aren't touched.`}
      actionLabel="Remove project"
      isActionLoading={isRemoving}
      onAction={onConfirm}
    />
  );
}

export interface RenameTerminalDialogProps {
  // The terminal tab being named; null closes it.
  terminal: { id: string; name: string | null; automaticTitle: string } | null;
  // Null brings the automatic title back.
  onRename: (id: string, name: string | null) => void;
  onClose: () => void;
}

// Names a terminal tab. The name sticks over any title the shell sets; saving
// it empty brings the automatic title back.
export function RenameTerminalDialog({
  terminal,
  onRename,
  onClose,
}: RenameTerminalDialogProps) {
  return (
    <Dialog
      isOpen={terminal !== null}
      width={384}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      {terminal && (
        <RenameForm
          key={terminal.id}
          name={terminal.name ?? ""}
          automaticTitle={terminal.automaticTitle}
          onSave={(name) => {
            onRename(terminal.id, name);
            onClose();
          }}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function RenameForm({
  name: initial,
  automaticTitle,
  onSave,
  onClose,
}: {
  name: string;
  automaticTitle: string;
  onSave: (name: string | null) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Layout
      header={
        <DialogHeader
          title="Rename terminal"
          subtitle="Leave it empty to use the title the shell sets."
          onOpenChange={(isOpen) => {
            if (!isOpen) onClose();
          }}
        />
      }
      content={
        <LayoutContent>
          <HStack
            as="form"
            id="terminal-rename"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              onSave(name.trim() || null);
            }}
          >
            <TextInput
              label="Name"
              isLabelHidden
              width="100%"
              value={name}
              onChange={setName}
              placeholder={automaticTitle}
              hasAutoFocus
            />
          </HStack>
        </LayoutContent>
      }
      footer={
        <LayoutFooter>
          <HStack gap={2} hAlign="end">
            <Button variant="ghost" label="Cancel" onClick={onClose} />
            <Button
              type="submit"
              form="terminal-rename"
              variant="primary"
              label="Rename"
            />
          </HStack>
        </LayoutFooter>
      }
    />
  );
}
