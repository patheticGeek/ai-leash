import { isUsable } from "@ai-leash/core/workspace";
import { OnboardingDialog as OnboardingDialogView } from "@ai-leash/ui/settings";
import { useAgentConfigs } from "@/data/agentSettings";
import { useAgents } from "@/data/agents";
import { setPreferences, usePreference } from "@/data/preferences";
import { useAppStore } from "@/store";
import AgentsPanel from "./tabs/AgentsPanel";
import { ThreadBehaviour } from "./tabs/PreferencePanels";
import ThreadDefaultsCards from "./tabs/ThreadDefaultsCards";

// The first-run dialog, shown while `onboardingDone` is unset: always the
// setup, so a provider can be added even when an agent CLI is already found.
export default function OnboardingDialog() {
  const done = usePreference("onboardingDone");
  return <Setup isOpen={!done} />;
}

function Setup({ isOpen }: { isOpen: boolean }) {
  const isLoadingModels = useAgents().some((agent) => agent.isLoading);
  const hasAgent = useAgentConfigs().some(isUsable);
  const startNewProjectlessThread = useAppStore(
    (s) => s.startNewProjectlessThread,
  );

  return (
    <OnboardingDialogView
      isOpen={isOpen}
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
