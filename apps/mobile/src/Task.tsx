import { useBoard } from "@ai-leash/client/board";
import { TaskScreen, type TaskSheet } from "@ai-leash/ui/mobile";
import { useCallback, useState } from "react";
import { whyNot } from "./access";
import { boardAccess, projectNameOf } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { isUncertain, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useAnswer } from "./useAnswer";
import { useFinishTask } from "./useFinishTask";
import {
  goBack,
  goBackFrom,
  isStillAt,
  openScreen,
  replaceScreen,
  sheetDepth,
  type TaskScreenRef,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useTask } from "./useTask";
import { useTaskAgent } from "./useTaskAgent";
import { useThreadRow } from "./useThreadRow";

/** One task of a board, of the computer the app is on. Key it by its id. */
export function Task({
  link,
  host,
  current,
  screen: { taskId, projectId, sheet },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: TaskScreenRef;
}) {
  const { api } = host;
  const { isOn, cannotOpen, cannotChange } = boardAccess(current);
  // It has the epics, and says when a task is another.
  const { board } = useBoard(api, projectId, { isOn });
  const { details, isGone, error, reload, save } = useTask(host, {
    projectId,
    taskId,
    version: board,
    isOn,
  });
  const task = details?.task ?? null;
  const threadId = task?.threadId ?? null;
  const [problem, setProblem] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const openSheet = useCallback(
    (next: TaskSheet) => {
      const ref = { taskId, projectId, sheet: next };
      // What the menu leads to takes its place.
      // Done, among the statuses, may have to be asked about first.
      if (sheet === "menu" || (sheet === "status" && next === "finish")) {
        replaceScreen(ref);
      } else openScreen(ref);
    },
    [taskId, projectId, sheet],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  const trySave = (patch: Parameters<typeof save>[0]) => {
    setProblem(null);
    save(patch).catch((e) => setProblem(messageOf(e)));
  };
  const picks = useTaskAgent({
    host,
    isOn: isOn && task !== null && threadId === null,
    agent: task?.agent ?? null,
    size: task?.size ?? null,
    areModelsOpen: sheet === "models",
    onChange: (agent) => trySave({ agent }),
  });
  const { finishTask, finish } = useFinishTask(host, {
    onAsk: () => onSheetChange("finish"),
  });

  const thread = useThreadRow(host, current, threadId) ?? null;
  const lastReply = useLastReply(host, threadId, thread?.lastReplyAt ?? null);
  const canStop = whyNot(current, "compose", "stop a turn") === null;
  const openThread = (id: string) => {
    const next = { threadId: id, parentId: null, sheet: null };
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };

  async function start() {
    const place = whereIsIt();
    setIsStarting(true);
    setProblem(null);
    try {
      const id = await api.board.startTask(taskId, null);
      if (isStillAt(place)) openThread(id);
    } catch (e) {
      setProblem(
        isUncertain(e)
          ? `${messageOf(e)} It may have started all the same.`
          : messageOf(e),
      );
    }
    setIsStarting(false);
  }

  async function remove() {
    const place = whereIsIt();
    setIsDeleting(true);
    try {
      await api.board.deleteTask(taskId);
      goBackFrom(place, sheetDepth() + 1);
    } catch (e) {
      setProblem(messageOf(e));
      goBackFrom(place, sheetDepth());
    }
    setIsDeleting(false);
  }

  return (
    <TaskScreen
      connection={connectionOf(current)}
      projectName={projectNameOf(current, projectId)}
      task={task}
      error={cannotOpen ?? error}
      onReload={reload}
      isGone={isGone}
      epics={board?.epics ?? []}
      isSharedCheckout={board?.isSharedCheckout ?? false}
      thread={thread}
      prompts={current.prompts}
      runsWith={details?.thread ?? null}
      lastReply={lastReply}
      cannotChange={cannotChange}
      picks={picks}
      onSave={trySave}
      onStart={start}
      isStarting={isStarting}
      onStop={
        canStop && threadId
          ? () => {
              api.compose.stop(threadId).catch((e) => setProblem(messageOf(e)));
            }
          : undefined
      }
      onOpenThread={openThread}
      onFinish={() => {
        if (task) finishTask(task);
      }}
      finish={finish}
      onDelete={remove}
      isWorking={isDeleting || finish.isWorking}
      problem={problem}
      onDismissProblem={() => setProblem(null)}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}

/** The last thing its agent said. `at`: when that was, as the list has it. */
function useLastReply(
  { api }: ThreadHost,
  threadId: string | null,
  at: number | null,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: another `at`, another reply
  const ask = useCallback(async () => {
    if (!threadId) return null;
    const { messages } = await api.threads.loadHistory(threadId);
    const reply = messages.findLast(
      (m) => m.role === "assistant" && m.content.trim() !== "",
    );
    return reply?.content ?? null;
  }, [api, threadId, at]);
  return useAnswer(threadId ?? "", threadId ? ask : null).answer;
}
