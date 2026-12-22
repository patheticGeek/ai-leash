import { isUsable } from "@ai-leash/core/workspace";
import { NewThreadHero as NewThreadHeroView } from "@ai-leash/ui/composer";
import { useState } from "react";
import { pickAndAddProject } from "@/app/projectActions";
import { useBackends } from "@/data/backends";
import { usePreference } from "@/data/preferences";
import AgentSetupCard from "@/features/settings/AgentSetupCard";
import { pickHint } from "@/lib/newThreadHints";
import { useAppStore } from "@/store";

// The new-thread screen's heading. Picking a project starts a fresh draft
// there (`startNewThread`), which re-targets the checkout bar under the
// composer and the "starts with" row; "Add project…" is the native folder
// picker (`pickAndAddProject`), which starts one in the new project. "No
// project" starts a thread with no project (`null`), in the home folder.
export default function NewThreadHero({
  projectRoot,
  onPrefill,
}: {
  projectRoot: string | null;
  // Puts text in the message box (the actions hint).
  onPrefill: (text: string) => void;
}) {
  const showHints = usePreference("showNewThreadHints");
  const noAgent = !useBackends().some(isUsable);
  const recentProjects = useAppStore((s) => s.recentProjects);
  const startNewThread = useAppStore((s) => s.startNewThread);
  const openSettings = useAppStore((s) => s.openSettings);
  // One hint per opening of the screen.
  const [hint] = useState(() => pickHint());
  return (
    <NewThreadHeroView
      projectRoot={projectRoot}
      recentProjects={recentProjects}
      onSelectProject={(path) => void startNewThread(path)}
      onAddProject={() => void pickAndAddProject()}
      setup={noAgent && <AgentSetupCard onAdd={() => openSettings("agents")} />}
      hint={
        showHints
          ? {
              text: hint.text,
              linkLabel: hint.linkLabel,
              onFollow: () =>
                hint.prefill
                  ? onPrefill(hint.prefill)
                  : openSettings(hint.panel, hint.setting),
            }
          : null
      }
    />
  );
}
