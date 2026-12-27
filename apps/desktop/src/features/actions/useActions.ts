import { useActionsOf } from "../../data/actions";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { useAppStore } from "../../store";

// The Actions of the checkout on screen, live: every caller (the Actions tab,
// the top bar's split button, `ActionTerminalTab`) sees a run start, stop or
// exit the moment it happens.
//
// A thread with no project (`hasProject: false`) has no Actions: its checkout
// is the home folder, which isn't a project.
export function useActions() {
  const active = useActiveCheckout();
  const hasProject = useAppStore((s) => s.projectRoot !== null);
  const checkout = hasProject ? active : null;
  return { ...useActionsOf(checkout), checkout, hasProject };
}
