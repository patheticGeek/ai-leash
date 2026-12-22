import { OpenInEditorButton } from "@ai-leash/ui/panels";
import { useState } from "react";
import { usePreference } from "@/data/preferences";
import { api } from "../lib/tauriApi";
import { useActiveCheckoutPath } from "../lib/useActiveCheckoutPath";

// Top-bar shortcut that opens the active thread's checkout (primary
// root or worktree) in the external editor configured under Settings >
// External editor.
export default function OpenInIdeButton() {
  const checkoutPath = useActiveCheckoutPath();
  const ideCommand = usePreference("ideCommand");
  const [error, setError] = useState<string | null>(null);

  if (!checkoutPath) return null;

  async function handleClick() {
    if (!checkoutPath) return;
    try {
      await api.openInIde(ideCommand, checkoutPath);
      setError(null);
    } catch (e) {
      console.error("open in external editor failed:", e);
      setError(String(e));
    }
  }

  return (
    <OpenInEditorButton
      command={ideCommand}
      error={error}
      onOpen={() => void handleClick()}
    />
  );
}
