import { ActionsScreen, type ActionsSheet } from "@ai-leash/ui/mobile";
import { useCallback } from "react";
import { whyNoActions, whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useActions } from "./useActions";
import { useCheckoutOwner } from "./useCheckout";
import type { ComputerLists } from "./useLists";
import {
  type ActionsScreenRef,
  goBack,
  openScreen,
  replaceScreen,
  useSheet,
} from "./useScreen";

/** A checkout's Actions, on the computer the app is on. Key it by whose that
 * is. */
export function Actions({
  link,
  computer,
  current,
  lists,
  screen: { actionsOf, sheet },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: ActionsScreenRef;
}) {
  const owner = useCheckoutOwner(lists, actionsOf);
  const { actions, error, retry, toggle, save, remove } = useActions(
    computer,
    current,
    actionsOf,
    true,
  );
  const openSheet = useCallback(
    (next: ActionsSheet) => openScreen({ actionsOf, sheet: next }),
    [actionsOf],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const openOutput = (actionId: string) => {
    const next = { outputOf: actionsOf, actionId, sheet: null };
    // What the menu leads to takes its place.
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };

  return (
    <ActionsScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      cannotOpen={whyNoActions(current)}
      cannotChange={
        whyNot(current, "actions.run", "run its Actions") ?? undefined
      }
      actions={actions}
      error={error}
      onReload={retry}
      onOpenOutput={(action) => openOutput(action.id)}
      onToggle={(action) => toggle(action, () => openOutput(action.id))}
      onSave={save}
      onDelete={remove}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
