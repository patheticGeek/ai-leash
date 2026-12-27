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
import { useToast } from "@ai-leash/ui/primitives";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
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
import {
  isUnlisted,
  newShellId,
  useCheckoutShells,
  useCloseShell,
  VIEWER,
  wasListed,
} from "./useShells";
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
  const showToast = useToast();
  const owner = useCheckoutOwner(lists, shellOf);
  const checkout = useCheckoutRef(shellOf);
  const cannotUse =
    whyNot(current, "terminals.stop", "use its terminals") ?? undefined;
  const { boxRef, term, isAtEnd, scrollToEnd, text, measure, refitBy } =
    useTerminalView({ isReadOnly: cannotUse !== undefined });
  const [info, setInfo] = useState<TerminalInfo | null>(null);
  const [said, setSaid] = useState<string>();
  const [isClosing, setIsClosing] = useState(false);
  const [isClosed, setIsClosed] = useState(false);
  const list = useCheckoutShells(
    computer,
    current,
    shellOf,
    cannotUse === undefined,
  ).value;
  const listed = list?.find((s) => s.terminalId === terminalId);
  const [isNew, setIsNew] = useState(() => isUnlisted(terminalId));
  if (isNew && listed) setIsNew(false);
  const isListed = listed !== undefined;
  useEffect(() => {
    if (isListed) wasListed(terminalId);
  }, [isListed, terminalId]);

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
      viewer: VIEWER,
    }),
  );
  // One that was ended is asked for no more, or it would be started anew.
  const isThere = (isNew || isListed) && !isClosing && !cannotUse;
  const stop = useRef(() => {});
  useEffect(() => {
    if (!term || !isThere) return;
    // One opened again is told of from the start.
    term.write("\x1bc");
    const opened = openShell(host, term, terminalId, {
      viewer: VIEWER,
      measure,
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
    refitBy.current = opened.refit;
    return () => {
      refitBy.current = null;
      opened.stop();
    };
  }, [host, term, terminalId, isThere, hold, measure, refitBy]);

  // Ended, here or on another device, or an old address.
  const isGone = isClosed || (list !== undefined && !isListed && !isNew);
  useEffect(() => {
    if (isGone) goBackFrom(whereIsIt(), sheetDepth() + 1);
  }, [isGone]);

  // What it's called is kept on the computer, for when it's started again.
  const canSave =
    info !== null &&
    cannotUse === undefined &&
    supports(current, "terminals.set_title");
  useEffect(() => {
    if (!said || !canSave) return;
    const timer = setTimeout(() => {
      host
        .request("terminals.set_title", { terminalId, title: said })
        .catch(() => {});
    }, TITLE_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [host, terminalId, said, canSave]);

  const openSheet = useCallback(
    (next: TerminalSheet) => openScreen({ shellOf, terminalId, sheet: next }),
    [shellOf, terminalId],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const close = useCloseShell(computer);
  // The computer's: the terminal's own telling is the newer.
  const name = info ? info.name : listed?.name;
  const number = info?.number ?? listed?.number;
  const automaticTitle = said ?? `Terminal ${number ?? ""}`.trim();

  return (
    <TerminalScreen
      connection={connectionOf(current)}
      title={name ?? automaticTitle}
      subtitle={owner.title}
      isBusy={info?.status === "running" && info.isBusy === true}
      name={name}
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
          terminalId: newShellId(),
          sheet: null,
        })
      }
      onRename={(next) => {
        host
          .request("terminals.set_name", {
            terminalId,
            name: next ?? undefined,
          })
          .catch((e) => showToast({ type: "error", body: explain(e) }));
      }}
      onClose={() => {
        // Not followed from here on, or it would be started anew.
        stop.current();
        setIsClosing(true);
        void close(terminalId).then((isDone) => {
          if (isDone) setIsClosed(true);
          else setIsClosing(false);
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
