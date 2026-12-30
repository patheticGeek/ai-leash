import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { NewTaskScreen, type NewTaskSheet } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useState } from "react";
import { boardAccess, projectNameOfBoard } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { newId } from "./newId";
import {
  changeNewTask,
  forgetNewTask,
  type StoredTask,
  useNewTaskDraft,
} from "./newTaskDraft";
import { useBoard } from "./useBoard";
import { showColumn } from "./useBoardView";
import type { ComputerLists } from "./useLists";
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
  computer,
  current,
  lists,
  screen: { newTaskIn: projectId, sheet },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: NewTaskScreenRef;
}) {
  const { host } = computer;
  const showToast = useToast();
  const { isOn, isOldHost, cannotChange } = boardAccess(current);
  const { board } = useBoard(computer, projectId, { isOn });
  const { pick, ...draft } = useNewTaskDraft(current.id, projectId);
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
    computer,
    isOn,
    agent: pick,
    size: draft.size ?? undefined,
    areModelsOpen: sheet === "models",
    onChange: (next) => change({ pick: next }),
  });

  async function create() {
    const place = whereIsIt();
    const {
      startsNow,
      title,
      description,
      status,
      priority,
      size,
      epicId,
      label,
      issueUrl,
      pullRequestUrl,
    } = draft;
    const starts = startsNow && status !== "done";
    const onCreated = async (task: BoardTask) => {
      forgetNewTask(current.id, projectId);
      showColumn(projectId, status === "unknown" ? "todo" : status);
      if (starts) await startNow(task.id, taskLabel(task), place);
      else goBackFrom(place);
    };
    const fields = {
      projectId,
      title: title.trim(),
      ...(description ? { description } : {}),
      status,
      ...(priority ? { priority } : {}),
      ...(size ? { size } : {}),
      ...(epicId ? { epicId } : {}),
      ...(isOldHost
        ? {}
        : {
            label: label.trim() || undefined,
            issueUrl: issueUrl.trim() || undefined,
            pullRequestUrl: pullRequestUrl.trim() || undefined,
          }),
      pick,
    };
    const what = JSON.stringify(fields);
    const taskId = draft.sent?.what === what ? draft.sent.taskId : newId();
    changeNewTask(current.id, projectId, { sent: { taskId, what } });
    setIsCreating(true);
    setError(null);
    try {
      const params = { taskId, ...fields };
      const { task } = await host.request("board.create_task", params);
      await onCreated(task);
    } catch (e) {
      setError(explain(e));
    }
    setIsCreating(false);
  }

  /** It's there by now, so it isn't made again if this fails. */
  async function startNow(taskId: string, name: string, place: string) {
    try {
      await host.request("board.start_task", { taskId });
      // Back on the board, where it now runs: as on the desktop, starting
      // doesn't open its thread.
      showColumn(projectId, "in_progress");
      goBackFrom(place);
    } catch (e) {
      showToast({
        type: "error",
        body: `${name} was created, but it didn't start: ${explain(e)}`,
      });
      goBackFrom(place);
    }
  }

  return (
    <NewTaskScreen
      connection={connectionOf(current)}
      projectName={projectNameOfBoard(lists, projectId)}
      draft={draft}
      onChange={change}
      epics={board?.epics ?? []}
      isSharedCheckout={board?.isSharedCheckout ?? false}
      hasNoLinks={isOldHost}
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
