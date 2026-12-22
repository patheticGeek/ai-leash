import { ActionsPanel } from "@ai-leash/ui/panels";
import { api } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";
import { useActions } from "../../actions/useActions";
import { useToggleAction } from "../../actions/useToggleAction";

// The side panel's Actions tab: the checkout's Actions, in `ActionsPanel`.
export default function ActionsTab() {
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const { actions, checkoutPath, hasProject, isLoading, error, refetch } =
    useActions();
  const toggle = useToggleAction(checkoutPath);
  return (
    <ActionsPanel
      actions={actions}
      hasProject={hasProject}
      isLoading={isLoading}
      error={error}
      onRetry={() => void refetch()}
      onToggle={(action) => void toggle(action)}
      onOpenOutput={(action) =>
        openPanelTab("action", { path: action.id, label: action.name })
      }
      onSave={async (id, name, command) => {
        if (!checkoutPath) return;
        if (id) await api.updateAction(checkoutPath, id, name, command);
        else await api.createAction(checkoutPath, name, command);
      }}
      onDelete={(action) => {
        if (checkoutPath) void api.deleteAction(checkoutPath, action.id);
      }}
    />
  );
}
