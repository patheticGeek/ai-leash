import { NewThreadScreen, type NewThreadSheet } from "@ai-leash/ui/mobile";
import { useState } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { pickNewThreadHint } from "./newThreadHints";
import type { ComputerLists } from "./useLists";
import { useNewThread } from "./useNewThread";
import {
  goBack,
  type NewThreadScreenRef,
  openScreen,
  replaceScreen,
  useSheet,
} from "./useScreen";

const openSheet = (sheet: NewThreadSheet) =>
  openScreen({ newThread: { sheet } });

/** Starting a thread on the computer the app is on. Key it by that. */
export function NewThread({
  link,
  computer,
  current,
  lists,
  screen: {
    newThread: { sheet },
  },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: NewThreadScreenRef;
}) {
  const onSheetChange = useSheet(sheet, openSheet);
  const cannotWrite = whyNot(current, "threads.start", "start threads");
  const { addToMessage, ...thread } = useNewThread({
    computer,
    current,
    lists,
    isOn: current.methods !== null && !cannotWrite,
    sheet,
    onSheetChange,
    // Back is to where this was opened from.
    onStarted: (threadId) =>
      replaceScreen({ threadId, parentId: null, sheet: null }),
  });
  // One each time the screen opens.
  const [hint] = useState(() =>
    pickNewThreadHint({
      project: thread.projectId !== null,
      threads: lists.all.threads.some(
        (t) => (t.projectId ?? null) === thread.projectId,
      ),
    }),
  );
  const { link: prefill } = hint;
  return (
    <NewThreadScreen
      {...thread}
      connection={connectionOf(current)}
      hint={{
        text: hint.text,
        link: prefill && {
          label: prefill.label,
          onFollow: () => addToMessage(prefill.text),
        },
      }}
      cannotWrite={cannotWrite ?? undefined}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
