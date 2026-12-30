import { host } from "../../../lib/host";
import { useAppStore } from "../../../store";

/** Opens the files agents show (their `open_file` tool), each in its thread's
 * side panel, until it's told to stop. Also for a thread that isn't on screen,
 * where it lands in the saved tabs. */
export function followOpenedFiles(): () => void {
  return host.subscribe(
    "opened_files",
    {},
    {
      onState: () => {},
      onEvents: (events) => {
        const { openAgentFile } = useAppStore.getState();
        for (const event of events) {
          if (event.type !== "opened") continue;
          openAgentFile(event.threadId, event.path, event.line);
        }
      },
      onError: console.error,
    },
  );
}
