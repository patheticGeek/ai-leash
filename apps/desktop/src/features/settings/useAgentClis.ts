import type { SetupCli } from "@ai-leash/ui/settings";
import { useQuery } from "@tanstack/react-query";
import { saveBackend, useBackends } from "../../data/backends";
import { qk } from "../../data/keys";
import { api } from "../../lib/tauriApi";

/**
 * The agent CLIs found on PATH, and adding one as its ACP preset: the same
 * ids and commands as Rust's `presets::CLI_PRESETS`, so adding one that was
 * deleted brings back exactly the preset. The built-in agents are always
 * listed, so they aren't offered here.
 */
export function useAgentClis(): {
  clis: SetupCli[];
  addCli: (cli: SetupCli) => Promise<void>;
} {
  const backends = useBackends();
  const { data = [] } = useQuery({
    queryKey: qk.agentClis,
    queryFn: () => api.detectAgentClis(),
    staleTime: 60_000,
  });
  const clis = data
    .filter((c) => c.installed)
    .map((c) => ({
      id: c.id,
      label: c.label,
      command: c.command,
      isAdded: backends.some((b) => b.id === c.id && b.enabled),
    }));

  const addCli = (cli: SetupCli) => {
    const existing = backends.find((b) => b.id === cli.id);
    return saveBackend(
      existing
        ? { ...existing, enabled: true }
        : {
            id: cli.id,
            label: cli.label,
            enabled: true,
            kind: "acp",
            launchCommand: cli.command,
          },
    );
  };

  return { clis, addCli };
}
