import {
  messagesToEntries,
  reconcileWithPersisted,
} from "@ai-leash/core/transcript";
import { replaceEqualDeep } from "@tanstack/react-query";
import { host } from "../../lib/hostApi";
import { useAppStore } from "../../store";
import { threadStreams } from "./threadStreams";

// How often a running sub-agent's saved transcript is read again while its
// events aren't followed.
export const REFRESH_MS = 2000;

// Fills the store's transcript of a sub-agent from its saved one: now, and
// while it runs again every `REFRESH_MS` for as long as nothing follows its
// events. Those are only followed by the thread stream that saw it start
// (`isSubAgentFollowed`): after switching threads or restarting the app
// nothing does, and what it does next only shows from disk, where the backend
// saves it as it goes. `onLoad` gets null after each load that worked, or why
// the first one didn't. Returns a stop.
export function syncSubAgentTranscript(
  subThreadId: string,
  status: "running" | "done" | "error" | undefined,
  onLoad: (error: string | null) => void,
): () => void {
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isFinished = status === "done" || status === "error";

  const load = async () => {
    const { messages } = await host.threads.loadHistory(subThreadId);
    if (isStopped) return;
    const saved = messagesToEntries(messages);
    // Live events are ahead of disk, so while they're followed they win.
    // Otherwise, and once it's finished, disk has the most there is; entries
    // that haven't changed are kept as they are, so their rows don't render
    // again.
    const isLive = !isFinished && threadStreams.isSubAgentFollowed(subThreadId);
    useAppStore
      .getState()
      .setSubAgentEntries(subThreadId, (prev) =>
        isLive
          ? reconcileWithPersisted(prev, saved)
          : replaceEqualDeep(prev, saved),
      );
    onLoad(null);
  };

  // One read at a time: the next waits for this one, however long it takes.
  const refreshLater = () => {
    if (isStopped || status !== "running") return;
    timer = setTimeout(() => {
      if (threadStreams.isSubAgentFollowed(subThreadId)) {
        refreshLater();
        return;
      }
      // One that fails is tried again; what's on screen stays.
      load()
        .catch(() => {})
        .finally(refreshLater);
    }, REFRESH_MS);
  };

  load()
    .catch((e: unknown) => {
      if (!isStopped) onLoad(String(e));
    })
    .finally(refreshLater);

  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}
