import { openShell } from "@ai-leash/client/terminals";
import { supports } from "@ai-leash/core/remote";
import type { TerminalInfo } from "@ai-leash/core/types";
import {
  modifiedText,
  type TerminalKey,
  type TerminalModifiers,
  terminalKeySequence,
} from "@ai-leash/core/workspace";
import { TerminalScreen, type TerminalSheet } from "@ai-leash/ui/mobile";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { addShell, nameShell, useDevicePreferences } from "./devicePreferences";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner, useCheckoutRef } from "./useCheckout";
import type { ComputerLists } from "./useLists";
import {
  goBack,
  goBackFrom,
  openScreen,
  replaceScreen,
  type ShellScreenRef,
  sheetDepth,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useCloseShell } from "./useShells";
import { useTerminalView } from "./useTerminalView";

/** As the desktop waits before it saves what a tab is called: shells retitle
 * on every prompt. */
const TITLE_SAVE_DELAY_MS = 1000;

const NONE: TerminalModifiers = { ctrl: false, alt: false };

/** A shell of the user's, on the computer the app is on. Key it by which. */
export function Shell({
  link,
  computer,
  current,
  lists,
  screen: { shellOf, terminalId, sheet },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: ShellScreenRef;
}) {
  const { host } = computer;
  const owner = useCheckoutOwner(lists, shellOf);
  const checkout = useCheckoutRef(shellOf);
  const shell = useDevicePreferences().shells[current.id]?.find(
    (s) => s.id === terminalId,
  );
  const cannotUse =
    whyNot(current, "terminals.stop", "use its terminals") ?? undefined;
  const { boxRef, term, isAtEnd, scrollToEnd, text } = useTerminalView({
    isReadOnly: cannotUse !== undefined,
  });
  const [info, setInfo] = useState<TerminalInfo | null>(null);
  const [said, setSaid] = useState<string>();
  const [isClosing, setIsClosing] = useState(false);

  // Read as it's typed, which is before it's drawn again.
  const held = useRef(NONE);
  const [modifiers, setModifiers] = useState(NONE);
  const hold = useCallback((next: TerminalModifiers) => {
    held.current = next;
    setModifiers(next);
  }, []);

  const start = useEffectEvent((size: { cols: number; rows: number }) =>
    host.request("terminals.start", {
      terminalId,
      threadId: owner.threadId ?? undefined,
      checkout,
      ...size,
    }),
  );
  const isThere = shell !== undefined && !isClosing && !cannotUse;
  const stop = useRef(() => {});
  useEffect(() => {
    if (!term || !isThere) return;
    // One opened again is told of from the start.
    term.write("\x1bc");
    const opened = openShell(host, term, terminalId, {
      start: (size) => start(size),
      onInfo: setInfo,
      onTitle: setSaid,
      typed: (data) => {
        const { ctrl, alt } = held.current;
        // What starts with Escape is a key's, or xterm's answer to a program.
        if ((!ctrl && !alt) || data.startsWith("\x1b")) return data;
        hold(NONE);
        return modifiedText(data, { ctrl, alt });
      },
      isFlowControlled: true,
    });
    stop.current = opened.stop;
    const resized = term.onResize(() => opened.tellSize());
    return () => {
      resized.dispose();
      opened.stop();
    };
  }, [host, term, terminalId, isThere, hold]);

  // Closed, here or from the list, or an old address.
  const isGone = shell === undefined;
  useEffect(() => {
    if (isGone) goBackFrom(whereIsIt(), sheetDepth() + 1);
  }, [isGone]);

  // What it's called is kept on the computer, for when it's started again.
  const title = shell?.name ?? said;
  const canSave =
    info !== null &&
    cannotUse === undefined &&
    supports(current, "terminals.set_title");
  useEffect(() => {
    if (!title || !canSave) return;
    const timer = setTimeout(() => {
      host
        .request("terminals.set_title", { terminalId, title })
        .catch(() => {});
    }, TITLE_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [host, terminalId, title, canSave]);

  const openSheet = useCallback(
    (next: TerminalSheet) => openScreen({ shellOf, terminalId, sheet: next }),
    [shellOf, terminalId],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const close = useCloseShell(computer, current.id);
  const automaticTitle = said ?? `Terminal ${shell?.number ?? ""}`;

  return (
    <TerminalScreen
      connection={connectionOf(current)}
      title={shell?.name ?? automaticTitle}
      subtitle={owner.title}
      isBusy={info?.status === "running" && info.isBusy === true}
      name={shell?.name}
      automaticTitle={automaticTitle}
      cannotUse={cannotUse}
      boxRef={boxRef}
      isAtEnd={isAtEnd}
      onScrollToEnd={scrollToEnd}
      outputText={text}
      modifiers={modifiers}
      onModifiersChange={hold}
      onKey={(key: TerminalKey) => {
        if (!term) return;
        const sequence = terminalKeySequence(
          key,
          held.current,
          term.modes.applicationCursorKeysMode,
        );
        hold(NONE);
        term.input(sequence);
      }}
      onNew={() =>
        replaceScreen({
          shellOf,
          terminalId: addShell(current.id, shellOf),
          sheet: null,
        })
      }
      onRename={(name) => nameShell(current.id, terminalId, name)}
      onClose={() => {
        // Not followed from here on, or it would be started anew.
        stop.current();
        setIsClosing(true);
        void close(terminalId).then((isDone) => {
          if (!isDone) setIsClosing(false);
        });
      }}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
