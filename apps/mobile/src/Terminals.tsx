import { BACKGROUND_TERMINALS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import { listedTerminalTitle } from "@ai-leash/core/workspace";
import { TerminalsScreen } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { whyNoTerminals, whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner } from "./useCheckout";
import type { ComputerLists } from "./useLists";
import { goBack, openScreen, type TerminalsScreenRef } from "./useScreen";
import { newShellId, useCheckoutShells, useCloseShell } from "./useShells";

/** A checkout's terminals, on the computer the app is on. Key it by whose that
 * is. */
export function Terminals({
  link,
  computer,
  current,
  lists,
  screen: { terminalsOf },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: TerminalsScreenRef;
}) {
  const { host, topics } = computer;
  const owner = useCheckoutOwner(lists, terminalsOf);
  const { threadId } = owner;
  const { value, error, retry } = useTopic(
    topics,
    BACKGROUND_TERMINALS,
    threadId !== null && supports(current, "background_terminals")
      ? { threadId }
      : null,
  );
  const showToast = useToast();
  const cannotUse =
    whyNot(current, "terminals.stop", "use its terminals") ?? undefined;
  const list = useCheckoutShells(
    computer,
    current,
    terminalsOf,
    cannotUse === undefined,
  );
  // Undefined until the computer says, which an AI Leash that lists none won't.
  const isListed = current.methods === null || supports(current, "terminals");
  const shells = isListed && !cannotUse ? list.value : [];
  const close = useCloseShell(computer);
  const openShell = (terminalId: string) =>
    openScreen({ shellOf: terminalsOf, terminalId, sheet: null });

  return (
    <TerminalsScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      cannotOpen={whyNoTerminals(current)}
      cannotUse={cannotUse}
      shells={shells?.map((shell) => ({
        id: shell.terminalId,
        title: listedTerminalTitle(shell),
        isBusy: shell.status === "running" && shell.isBusy === true,
      }))}
      onNew={
        supports(current, "terminals") && supports(current, "terminals.start")
          ? () => openShell(newShellId())
          : undefined
      }
      onOpenShell={openShell}
      onCloseShell={(id) => void close(id)}
      // A project without its own thread yet has had no agent to start one.
      terminals={threadId === null && lists.toldAt > 0 ? [] : value}
      error={error?.message ?? list.error?.message ?? null}
      onReload={() => {
        retry();
        list.retry();
      }}
      onOpen={(terminalId) =>
        openScreen({ outputOf: terminalsOf, terminalId, sheet: null })
      }
      onStop={(terminalId) => {
        host
          .request("terminals.stop", { terminalId })
          .catch((e) => showToast({ type: "error", body: explain(e) }));
      }}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
