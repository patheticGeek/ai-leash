import { useActions } from "../../actions/useActions";
import RunTerminal from "./RunTerminal";

// Shows an Action's current or most recent run rather than spawning one —
// unlike TerminalPanel, the process (if any) was started from the Actions
// tab or by an agent's run_action. Reads the same event-fed
// `qk.actions(checkoutPath)` cache entry every other Actions view does (the
// focused conversation's checkout — see `actions.rs`'s `run_key`), so a new
// run (a fresh `runId`) re-attaches and an ended one stops taking input.
export default function ActionTerminalTab({ actionId }: { actionId: string }) {
  const { actions } = useActions();
  const action = actions.find((a) => a.id === actionId);
  return (
    <RunTerminal
      runId={action?.runId ?? null}
      livePtyId={action?.running ? action.ptyId : null}
    />
  );
}
