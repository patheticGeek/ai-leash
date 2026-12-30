import type { FoundTask } from "@ai-leash/core/types";
import { useEffect, useState } from "react";
import type { ComputerHost } from "./link/computerHosts";

/** The tasks `@task:` mentions name on the computer, by their handles, and whose
 * they are; neither for one that was deleted. None for what the computer hasn't
 * said (one that's too old never does). */
export function useFoundTasks(
  { host }: ComputerHost,
  handles: readonly string[],
): Record<string, FoundTask> {
  const [found, setFound] = useState<Record<string, FoundTask>>({});
  // Asked again when they change, not on each keystroke.
  const asked = JSON.stringify(handles);
  useEffect(() => {
    for (const handle of JSON.parse(asked) as string[]) {
      host.request("board.find_task", { handle }).then(
        (task) => setFound((all) => ({ ...all, [handle]: task })),
        // It stays unnamed.
        () => {},
      );
    }
  }, [host, asked]);
  return found;
}
