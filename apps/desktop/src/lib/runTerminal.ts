import type { Terminal } from "@xterm/xterm";
import { followTerminal, terminalInput } from "./terminalClient";

/** Shows in `term` what an Action's run or an agent's background terminal
 * says, under the command it was started with, and has typing reach it while
 * it runs. `onRunning` is when it may have to be told its size (`tellSize`). */
export function showRun(
  term: Terminal,
  terminalId: string,
  onRunning: () => void,
): { tellSize: () => void; stop: () => void } {
  const input = terminalInput(terminalId);
  let isRunning = false;
  // How much of what's being parsed was said before: xterm answers what that
  // asks (where the cursor is, its colours) as if it had just been asked, which
  // the process would take for typing.
  let replaying = 0;
  // The size it has, so that a refit which doesn't change it sends nothing.
  let size = "";
  const unfollow = followTerminal(terminalId, {
    onStart: ({ info }) => {
      size = `${info.cols}x${info.rows}`;
      // As at a shell prompt: a dimmed `$`, then the command. It's written
      // here, so what an agent reads back is the output alone.
      if (info.command) term.write(`\x1b[2m$\x1b[22m ${info.command}\r\n`);
    },
    write: (bytes, isOld) => {
      if (!isOld) return term.write(bytes);
      replaying++;
      term.write(bytes, () => {
        replaying--;
      });
    },
    onInfo: (info) => {
      isRunning = info.status === "running";
      if (isRunning) onRunning();
    },
  });
  const typing = term.onData((data) => {
    if (isRunning && !replaying) input.write(data);
  });
  return {
    tellSize() {
      const next = `${term.cols}x${term.rows}`;
      if (!isRunning || next === size) return;
      size = next;
      input.resize(term.cols, term.rows);
    },
    stop() {
      unfollow();
      typing.dispose();
    },
  };
}
