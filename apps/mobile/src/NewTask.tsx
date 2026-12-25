import { useBoard } from "@ai-leash/client/board";
import { taskLabel } from "@ai-leash/core/text";
import type { Task } from "@ai-leash/core/types";
import { NewTaskScreen, type NewTaskSheet } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useState } from "react";
import { boardAccess, projectNameOf } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { isUncertain, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import {
  changeNewTask,
  forgetNewTask,
  type StoredTask,
  useNewTaskDraft,
} from "./newTaskDraft";
import { showColumn } from "./useBoardView";
import {
  goBack,
  goBackFrom,
  type NewTaskScreenRef,
  openScreen,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useTaskAgent } from "./useTaskAgent";

/** Writing a project's next task. */
export function NewTask({
  link,
  host,
  current,
  screen: { newTaskIn: projectId, sheet },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: NewTaskScreenRef;
}) {
  const { board: api } = host.api;
  const showToast = useToast();
  const { isOn, cannotChange } = boardAccess(current);
  const { board } = useBoard(host.api, projectId, { isOn });
  const { agent, ...draft } = useNewTaskDraft(current.id, projectId);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (changes: Partial<StoredTask>) => {
    if (!isCreating) changeNewTask(current.id, projectId, changes);
  };
  const openSheet = useCallback(
    (next: NewTaskSheet) => openScreen({ newTaskIn: projectId, sheet: next }),
    [projectId],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const picks = useTaskAgent({
    host,
    isOn,
    agent,
    size: draft.size,
    areModelsOpen: sheet === "models",
    onChange: (next) => change({ agent: next }),
  });

  async function create() {
    const place = whereIsIt();
    const { startsNow, priority, ...fields } = draft;
    const starts = startsNow && fields.status !== "done";
    const task = {
      ...fields,
      title: fields.title.trim(),
      ...(priority ? { priority } : {}),
      agent,
    };
    const onCreated = async ({ id, number, status }: Task) => {
      forgetNewTask(current.id, projectId);
      showColumn(projectId, status);
      if (starts) await startNow(id, taskLabel(number), place);
      else goBackFrom(place);
    };
    setIsCreating(true);
    setError(null);
    try {
      await onCreated(await api.createTask(projectId, task));
    } catch (e) {
      setError(
        isUncertain(e)
          ? `${messageOf(e)} It may be on the board all the same: look there first.`
          : messageOf(e),
      );
    }
    setIsCreating(false);
  }

  /** It's there by now, so it isn't made again if this fails. */
  async function startNow(taskId: string, name: string, place: string) {
    try {
      await api.startTask(taskId, null);
      // Back on the board, where it now runs: as on the desktop, starting
      // doesn't open its thread.
      showColumn(projectId, "in_progress");
      goBackFrom(place);
    } catch (e) {
      showToast({
        type: "error",
        body: `${name} was created, but it didn't start: ${messageOf(e)}`,
      });
      goBackFrom(place);
    }
  }

  return (
    <NewTaskScreen
      connection={connectionOf(current)}
      projectName={projectNameOf(current, projectId)}
      draft={draft}
      onChange={change}
      epics={board?.epics ?? []}
      isSharedCheckout={board?.isSharedCheckout ?? false}
      picks={picks}
      cannotCreate={cannotChange}
      isCreating={isCreating}
      error={error}
      onDismissError={() => setError(null)}
      onCreate={create}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
