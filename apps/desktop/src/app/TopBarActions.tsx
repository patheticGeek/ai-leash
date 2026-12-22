import { ActionsSplitButton } from "@ai-leash/ui/panels";
import { useActions } from "../features/actions/useActions";
import { useToggleAction } from "../features/actions/useToggleAction";

// Top-bar shortcut for the Actions tab (`ActionsTab.tsx`).
export default function TopBarActions() {
  const { actions, checkoutPath } = useActions();
  const toggle = useToggleAction(checkoutPath);
  return <ActionsSplitButton actions={actions} onToggle={toggle} />;
}
