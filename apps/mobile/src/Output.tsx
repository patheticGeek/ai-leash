import { showRun } from "@ai-leash/client/terminals";
import { BACKGROUND_TERMINALS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import { OutputScreen, type OutputSheet } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useActions } from "./useActions";
import { useCheckoutOwner } from "./useCheckout";
import type { ComputerLists } from "./useLists";
import {
  goBack,
  goBackFrom,
  type OutputScreenRef,
  openScreen,
  sheetDepth,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useTerminalView } from "./useTerminalView";

/** What an Action of a checkout, or a background terminal of an agent's, says,
 * on the computer the app is on. Key it by which. */
export function Output({
  link,
  computer,
  current,
  lists,
  screen: { outputOf, actionId, terminalId, sheet },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: OutputScreenRef;
}) {
  const { host, topics } = computer;
  const isAction = actionId !== undefined;
  const owner = useCheckoutOwner(lists, outputOf);
  const { actions, toggle, save, remove } = useActions(
    computer,
    current,
    outputOf,
    isAction,
  );
  const action = actions?.find((a) => a.id === actionId) ?? null;
  const { threadId } = owner;
  const terminals = useTopic(
    topics,
    BACKGROUND_TERMINALS,
    !isAction && threadId !== null && supports(current, "background_terminals")
      ? { threadId }
      : null,
  ).value;
  const terminal = terminals?.find((t) => t.id === terminalId) ?? null;
  const showToast = useToast();

  // Each run of an Action has a terminal of its own.
  const runId = isAction ? action?.run?.terminalId : terminalId;
  const { boxRef, term, isAtEnd, scrollToEnd, text } = useTerminalView({
    isReadOnly: true,
  });
  const [problem, setProblem] = useState<{
    runId: string;
    message: string;
  } | null>(null);
  useEffect(() => {
    if (!term || !runId) return;
    setProblem(null);
    // Clears it of the run before, after what's still being written.
    term.write("\x1bc");
    return showRun(host, term, runId, {
      isReadOnly: true,
      isFlowControlled: true,
      onError: (e) => setProblem({ runId, message: explain(e) }),
    }).stop;
  }, [host, term, runId]);

  // Deleted, here or on the computer.
  const isDeleted = isAction && actions !== undefined && !action;
  useEffect(() => {
    if (isDeleted) goBackFrom(whereIsIt(), sheetDepth() + 1);
  }, [isDeleted]);

  const openSheet = useCallback(
    (next: OutputSheet) =>
      openScreen({ outputOf, actionId, terminalId, sheet: next }),
    [outputOf, actionId, terminalId],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const isGone = !isAction && terminals !== undefined && !terminal;

  return (
    <OutputScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      subject={
        isAction
          ? {
              type: "action",
              action,
              onToggle: (of) => toggle(of, () => {}),
              onSave: save,
              onDelete: remove,
            }
          : {
              type: "terminal",
              terminal,
              onStop: (id) => {
                host
                  .request("terminals.stop", { terminalId: id })
                  .catch((e) => showToast({ type: "error", body: explain(e) }));
              },
            }
      }
      error={
        isGone
          ? "That terminal is gone."
          : problem && problem.runId === runId
            ? problem.message
            : null
      }
      cannotChange={
        (isAction
          ? whyNot(current, "actions.run", "run its Actions")
          : whyNot(current, "terminals.stop", "stop its terminals")) ??
        undefined
      }
      boxRef={boxRef}
      isAtEnd={isAtEnd}
      onScrollToEnd={scrollToEnd}
      outputText={text}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
