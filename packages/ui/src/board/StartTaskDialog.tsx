import { effortForSize } from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask, ThreadPick } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Icon } from "@astryxdesign/core/Icon";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
  VStack,
} from "@astryxdesign/core/Layout";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Play } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { isEdited, useDiscardGuard } from "../primitives/useDiscardGuard";

export interface StartTaskDialogProps {
  // The task to start, whole (`board.task`); null closes it.
  task: BoardTask | null;
  onClose: () => void;
  // Starts it and closes the dialog (then opens its thread, if asked to); a
  // rejection keeps it open with the message.
  onStart: (pick: ThreadPick, openAfter: boolean) => Promise<void>;
  // The agent, model, effort and permission rows (`StartAgentFields`),
  // whose options are the app's.
  renderAgentFields: (
    pick: ThreadPick,
    onChange: (pick: ThreadPick) => void,
  ) => ReactNode;
}

// Picks how to start a task — which agent, model, effort level and
// permission its thread runs with, prefilled from the task's saved settings —
// then starts it. Opened by a card's Start.
export default function StartTaskDialog({
  task,
  onClose,
  onStart,
  renderAgentFields,
}: StartTaskDialogProps) {
  const [pick, setPick] = useState<ThreadPick>({});
  const [openAfter, setOpenAfter] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What it opened with, so a backdrop click only asks once it's changed.
  const [initial, setInitial] = useState<unknown>(null);

  // Fresh choices every time it opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only on open
  useEffect(() => {
    if (task) {
      const fresh = task.pick ?? {};
      setPick(fresh);
      setError(null);
      setInitial({ pick: fresh, openAfter });
    }
  }, [task]);

  const guard = useDiscardGuard(
    task !== null,
    initial !== null && isEdited(initial, { pick, openAfter }),
    onClose,
  );

  async function start() {
    if (!task || starting) return;
    setStarting(true);
    setError(null);
    try {
      await onStart(pick, openAfter);
    } catch (err) {
      setError(String(err));
    }
    setStarting(false);
  }

  const sizeEffort = effortForSize(task?.size);

  return (
    <>
      {guard.confirm}
      <Dialog
        isOpen={task !== null}
        onOpenChange={guard.onOpenChange}
        width={576}
      >
        <Layout
          header={
            <DialogHeader
              title={`Start ${task ? taskLabel(task.number) : "task"}`}
              subtitle={task?.title}
              onOpenChange={onClose}
            />
          }
          content={
            <LayoutContent>
              <VStack gap={5}>
                <Text color="secondary">
                  The task gets its own thread, which starts working on it
                  straight away. In a git repository it also gets its own
                  worktree, on a new task/{task?.number}-… branch.
                </Text>
                <VStack gap={2}>
                  <Heading level={4} weight="normal">
                    Agent
                  </Heading>
                  {renderAgentFields(pick, setPick)}
                  <Text type="supporting" color="secondary">
                    Default choices use saved task values, then Settings &gt;
                    Threads &gt; Task thread.
                  </Text>
                  {!pick.effort && sizeEffort && (
                    <Text type="supporting" color="secondary">
                      The native agent uses {sizeEffort} effort for a task this
                      size unless you pick otherwise.
                    </Text>
                  )}
                </VStack>
                <CheckboxInput
                  label="Open its thread after starting"
                  value={openAfter}
                  onChange={setOpenAfter}
                />
                {error && (
                  <Banner
                    status="error"
                    title="Couldn't start the task"
                    description={error}
                  />
                )}
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="end">
                <Button variant="secondary" label="Cancel" onClick={onClose} />
                <Button
                  variant="primary"
                  label={starting ? "Starting…" : "Start"}
                  icon={<Icon icon={Play} size="sm" />}
                  isDisabled={starting}
                  onClick={start}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
}
