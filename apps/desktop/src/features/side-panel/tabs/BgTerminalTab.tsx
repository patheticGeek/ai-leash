import { useBgTerminals } from "@/data/bgTerminals";
import { useAppStore } from "../../../store";
import RunTerminal from "./RunTerminal";

// One agent background terminal's output (`bg_terminals.rs`), live while it
// runs and kept after it ends, under the command that was run; typing
// reaches the process while it runs.
// Removed (or pruned) terminals leave an empty terminal.
export default function BgTerminalTab({ terminalId }: { terminalId: string }) {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const terminal = useBgTerminals(activeThreadId).find(
    (t) => t.id === terminalId,
  );
  return (
    <RunTerminal
      runId={terminal ? terminal.id : null}
      livePtyId={terminal?.ptyId ?? null}
      command={terminal?.command}
    />
  );
}
