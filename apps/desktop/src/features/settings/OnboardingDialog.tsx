import { isUsable } from "@ai-leash/core/workspace";
import {
  OnboardingDialog as OnboardingDialogView,
  WelcomeDialog,
} from "@ai-leash/ui/settings";
import { useEffect, useState } from "react";
import { useBackends } from "@/data/backends";
import { usePreference, useSetPreferences } from "@/data/preferences";
import { useAcpDiscovering } from "@/lib/acpCatalogQuery";
import { type FirstRun, firstRunAtLaunch } from "@/lib/firstRun";
import { useAppStore } from "@/store";
import AgentsPanel from "./tabs/AgentsPanel";
import { ThreadBehaviour } from "./tabs/PreferencePanels";
import ThreadDefaultsCards from "./tabs/ThreadDefaultsCards";
import { tryWelcomeFeature } from "./welcomeTry";

// The first-run dialog, shown while `onboardingDone` is unset: the setup when
// no agent can run (a built-in one whose CLI is installed counts), else only
// things to try.
export default function OnboardingDialog() {
  const done = usePreference("onboardingDone");
  const setPreferences = useSetPreferences();
  // Decided once at launch, so adding the first agent neither closes the
  // setup part-way through nor swaps it for the features.
  const [firstRun, setFirstRun] = useState<FirstRun | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only at launch
  useEffect(() => {
    if (!done) void firstRunAtLaunch().then(setFirstRun);
  }, []);

  if (firstRun === "features") {
    return (
      <WelcomeDialog
        isOpen={!done}
        onTry={(feature) =>
          void tryWelcomeFeature(feature, () =>
            setPreferences({ onboardingDone: true }),
          )
        }
        onClose={() => setPreferences({ onboardingDone: true })}
      />
    );
  }
  if (firstRun === "setup") return <Setup isOpen={!done} />;
  return null;
}

function Setup({ isOpen }: { isOpen: boolean }) {
  const setPreferences = useSetPreferences();
  const isLoadingModels = useAcpDiscovering();
  const hasAgent = useBackends().some(isUsable);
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
      onTry={(feature) =>
        void tryWelcomeFeature(feature, () =>
          setPreferences({ onboardingDone: true }),
        )
      }
      // Lands on a new thread with no project picked, with the agent just
      // added.
      onFinish={() => {
        setPreferences({ onboardingDone: true });
        void startNewProjectlessThread();
      }}
    />
  );
}
