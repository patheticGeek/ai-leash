import { isUsable } from "@ai-leash/core/workspace";
import { OnboardingDialog as OnboardingDialogView } from "@ai-leash/ui/settings";
import { useState } from "react";
import { useBackends } from "@/data/backends";
import { usePreference, useSetPreferences } from "@/data/preferences";
import { useAcpDiscovering } from "@/lib/acpCatalogQuery";
import { useAppStore } from "@/store";
import AgentsPanel from "./tabs/AgentsPanel";
import { ThreadBehaviour } from "./tabs/PreferencePanels";
import ThreadDefaultsCards from "./tabs/ThreadDefaultsCards";

// The first-run setup, shown only when `onboardingDone` is unset and no agent
// can run at launch (a built-in one whose CLI is installed counts).
export default function OnboardingDialog() {
  const done = usePreference("onboardingDone");
  const setPreferences = useSetPreferences();
  const isLoadingModels = useAcpDiscovering();
  const hasAgent = useBackends().some(isUsable);
  // Decided once at launch, so adding the first agent doesn't close the
  // dialog part-way through.
  const [needed] = useState(!done && !hasAgent);
  const startNewProjectlessThread = useAppStore(
    (s) => s.startNewProjectlessThread,
  );

  return (
    <OnboardingDialogView
      isOpen={needed && !done}
      hasAgent={hasAgent}
      isLoadingModels={isLoadingModels}
      renderAgents={(onDirtyChange) => (
        <AgentsPanel onDirtyChange={onDirtyChange} split />
      )}
      threadDefaults={<ThreadDefaultsCards />}
      threadBehaviour={<ThreadBehaviour />}
      // Lands on a new thread with no project picked, with the agent just
      // added.
      onFinish={() => {
        setPreferences({ onboardingDone: true });
        void startNewProjectlessThread();
      }}
    />
  );
}
