import { ActionsPanel } from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { deleteAction, saveAction } from "../../../data/actions";
import { useAppStore } from "../../../store";
import { useActions } from "../../actions/useActions";
import { useToggleAction } from "../../actions/useToggleAction";

// The side panel's Actions tab: the checkout's Actions, in `ActionsPanel`.
export default function ActionsTab() {
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const { actions, checkout, hasProject, isLoading, error, refetch } =
    useActions();
  const toggle = useToggleAction(checkout?.ref);
  const showToast = useToast();
  // Their file may not be one that can be changed.
  const sayWhy = (e: unknown) => showToast({ type: "error", body: String(e) });
  return (
    <ActionsPanel
      actions={actions}
      hasProject={hasProject}
      isLoading={isLoading}
      error={error}
      onRetry={refetch}
      onToggle={(action) => void toggle(action)}
      onOpenOutput={(action) =>
        openPanelTab("action", { path: action.id, label: action.name })
      }
      onSave={async (id, name, command) => {
        if (!checkout) return;
        const saved = saveAction(checkout.ref, id, name, command);
        saved.catch(sayWhy);
        await saved;
      }}
      onDelete={(action) => {
        if (checkout) deleteAction(checkout.ref, action.id).catch(sayWhy);
      }}
    />
  );
}
