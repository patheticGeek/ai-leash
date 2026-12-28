import { HtmlPreviewPanel } from "@ai-leash/ui/panels";
import type { WorkspaceTab } from "../../store";
import { useSaveHtml } from "./useHtmlPreviewActions";

// A thread's ```html block in a tab of its own. An `.html` file is a page in a
// Browser tab instead (`BrowserTab`).
export default function HtmlPreviewTab({ tab }: { tab: WorkspaceTab }) {
  const saveHtml = useSaveHtml();
  return (
    <HtmlPreviewPanel
      title={tab.label}
      html={tab.html ?? ""}
      onSave={(html) => void saveHtml(html)}
    />
  );
}
