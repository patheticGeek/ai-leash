import { pickHint } from "@ai-leash/core/new-thread";
import { isUsable } from "@ai-leash/core/workspace";
import { NewThreadHero as NewThreadHeroView } from "@ai-leash/ui/composer";
import { useState } from "react";
import { pickAndAddProject } from "@/app/projectActions";
import { useAgentConfigs } from "@/data/agentSettings";
import { drafts } from "@/data/drafts";
import { usePreference } from "@/data/preferences";
import { useProjects } from "@/data/projects";
import { getThreads } from "@/data/threads";
import AgentSetupCard from "@/features/settings/AgentSetupCard";
import { type HintAction, offeredHints } from "@/lib/newThreadHints";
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
  // Puts text in the message box (a hint's link).
  onPrefill: (text: string) => void;
}) {
  const showHints = usePreference("showNewThreadHints");
  const noAgent = !useAgentConfigs().some(isUsable);
  const projects = useProjects();
  const projectId = projects.find((p) => p.rootPath === projectRoot)?.id;
  const startNewThread = useAppStore((s) => s.startNewThread);
  const openSettings = useAppStore((s) => s.openSettings);
  const openProjectBoard = useAppStore((s) => s.openProjectBoard);
  // One hint per opening of the screen.
  const [hint] = useState(() =>
    pickHint(
      offeredHints({
        project: projectRoot !== null,
        // What `@thread:` can list here (`useMentionThreads`).
        threads: getThreads().some((t) => t.projectId === projectId),
      }),
    ),
  );
  // What's written goes along to the project that's picked.
  async function pick(start: () => Promise<unknown>) {
    const openProject = () => useAppStore.getState().projectId ?? undefined;
    const from = openProject();
    await start();
    if (useAppStore.getState().activeThreadId !== null) return;
    await drafts.move({ projectId: from }, { projectId: openProject() });
  }
  function follow(action: HintAction) {
    switch (action.kind) {
      case "settings":
        openSettings(action.panel, action.setting);
        break;
      case "prefill":
        onPrefill(action.text);
        break;
      case "board":
        if (projectRoot !== null) void openProjectBoard(projectRoot);
        break;
    }
  }
  const { link } = hint;
  return (
    <NewThreadHeroView
      projectRoot={projectRoot}
      recentProjects={projects.map(({ rootPath, name }) => ({
        path: rootPath,
        name,
      }))}
      onSelectProject={(path) => void pick(() => startNewThread(path))}
      onAddProject={() => void pick(pickAndAddProject)}
      setup={noAgent && <AgentSetupCard onAdd={() => openSettings("agents")} />}
      hint={
        showHints
          ? {
              text: hint.text,
              link: link && {
                label: link.label,
                onFollow: () => follow(link.action),
              },
            }
          : null
      }
    />
  );
}
