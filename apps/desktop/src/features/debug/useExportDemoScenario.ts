import {
  type DemoThreadMeta,
  scenarioFromThread,
  scrubScenario,
} from "@ai-leash/core/demo";
import type { Thread } from "@ai-leash/core/types";
import { useToast } from "@ai-leash/ui/primitives";
import { homeDir } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { useCallback } from "react";
import { useAgentConfigs } from "../../data/agentSettings";
import { usePreference } from "../../data/preferences";
import { projectRootOf } from "../../data/projects";
import { threadStreams } from "../../data/threadStreams";
import { api } from "../../lib/tauriApi";

export type ExportDemoScenario = (
  thread: Thread,
  options: { scrub: boolean },
) => void;

function lastPart(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function fileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${slug || "thread"}.scenario.json`;
}

// Debug mode's "Export as demo scenario" (`docs/features/debug-mode.md`): a
// whole thread as a `DemoScenario` (`scenarioFromThread` in
// `@ai-leash/core/demo`, which documents how the times are made up),
// written where the user picks with a native Save dialog. `scrub` makes
// the home folder `/home/you` and the username `you`, and cuts paths
// outside the thread's checkout down to their last part
// (`scrubScenario`). Null while debug mode is off: the menu item isn't
// there then.
export function useExportDemoScenario(): ExportDemoScenario | null {
  const enabled = usePreference("debugModeEnabled");
  const configs = useAgentConfigs();
  const showToast = useToast();
  const exportScenario = useCallback<ExportDemoScenario>(
    (thread, { scrub }) => {
      const run = async () => {
        const title = thread.title ?? "Untitled thread";
        const path = await save({
          defaultPath: fileName(title),
          filters: [{ name: "Demo scenario", extensions: ["json"] }],
        });
        if (!path) return;
        const { agent, model } = thread.pick ?? {};
        const config = configs.find((c) => c.id === agent);
        const projectRoot = projectRootOf(thread);
        const meta: DemoThreadMeta = {
          id: thread.id,
          title,
          ...(projectRoot ? { project: lastPart(projectRoot) } : {}),
          ...(config ? { agent: config.name } : {}),
          ...(model ? { model } : {}),
        };
        const items = await threadStreams.loadWhole(thread.id);
        let scenario = scenarioFromThread(items, meta);
        if (scrub) {
          scenario = scrubScenario(scenario, {
            home: await homeDir(),
            projectRoot: thread.worktreePath ?? projectRoot,
          });
        }
        await api.saveTextFileAs(
          path,
          `${JSON.stringify(scenario, null, 2)}\n`,
        );
        showToast({ body: `Saved ${path}` });
      };
      run().catch((e: unknown) =>
        showToast({ type: "error", body: `Couldn't export: ${String(e)}` }),
      );
    },
    [configs, showToast],
  );
  return enabled ? exportScenario : null;
}
