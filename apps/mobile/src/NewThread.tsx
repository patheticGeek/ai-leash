import { NewThreadScreen, type NewThreadSheet } from "@ai-leash/ui/mobile";
import { useState } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { useDevicePreferences } from "./devicePreferences";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { pickNewThreadHint } from "./newThreadHints";
import { whyNoGit } from "./useGit";
import type { ComputerLists } from "./useLists";
import { useNewThread } from "./useNewThread";
import { useQuotas } from "./useQuotas";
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
  const { addToMessage, switchBranch, ...thread } = useNewThread({
    link,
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
  const quotas = useQuotas(computer, current);
  // One each time the screen opens.
  const [hint] = useState(() =>
    pickNewThreadHint({
      project: thread.projectId !== null,
      threads: lists.all.threads.some(
        (t) => (t.projectId ?? null) === thread.projectId,
      ),
    }),
  );
  const { showNewThreadHints } = useDevicePreferences();
  const { link: prefill } = hint;
  const { projectId } = thread;
  return (
    <NewThreadScreen
      {...thread}
      connection={connectionOf(current)}
      hint={
        showNewThreadHints
          ? {
              text: hint.text,
              link: prefill && {
                label: prefill.label,
                onFollow: () => addToMessage(prefill.text),
              },
            }
          : null
      }
      cannotWrite={cannotWrite ?? undefined}
      quotas={quotas}
      onManageCheckouts={
        projectId !== null && !whyNoGit(current)
          ? // In the sheet's place: Back is to the message.
            () =>
              replaceScreen({
                gitOf: { projectId },
                sheet: null,
                isPicking: true,
              })
          : undefined
      }
      onSwitchBranch={
        whyNot(current, "git.switch", "change its branches")
          ? undefined
          : switchBranch
      }
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
