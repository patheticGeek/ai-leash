import {
  followTerminal,
  type TerminalHost,
  terminalInput,
} from "./followTerminal";

/** What `showRun` needs of an xterm. */
export interface RunScreen {
  readonly cols: number;
  readonly rows: number;
  write: (data: string | Uint8Array, onParsed?: () => void) => void;
  onData: (listener: (data: string) => void) => { dispose: () => void };
}

export interface ShowRunOptions {
  /** When it may have to be told its size (`tellSize`). */
  onRunning?: () => void;
  onError?: (error: unknown) => void;
  /** Only to look at: nothing is typed into it, and it keeps its size. */
  isReadOnly?: boolean;
  /** As a `TerminalReader`'s. */
  isFlowControlled?: boolean;
}

/** Shows in `term` what an Action's run or an agent's background terminal
 * says, under the command it was started with, and has typing reach it while
 * it runs. */
export function showRun(
  host: TerminalHost,
  term: RunScreen,
  terminalId: string,
  {
    onRunning,
    onError,
    isReadOnly = false,
    isFlowControlled,
  }: ShowRunOptions = {},
): { tellSize: () => void; stop: () => void } {
  const input = terminalInput(host, terminalId);
  let isRunning = false;
  // How much of what's being parsed was said before: xterm answers what that
  // asks (where the cursor is, its colours) as if it had just been asked, which
  // the process would take for typing.
  let replaying = 0;
  // The size it has, so that a refit which doesn't change it sends nothing.
  let size = "";
  const unfollow = followTerminal(host, terminalId, {
    onStart: ({ info }) => {
      size = `${info.cols}x${info.rows}`;
      // As at a shell prompt: a dimmed `$`, then the command. It's written
      // here, so what an agent reads back is the output alone.
      if (info.command) term.write(`\x1b[2m$\x1b[22m ${info.command}\r\n`);
    },
    write: (bytes, isOld, taken) => {
      if (!isOld) return term.write(bytes, taken);
      replaying++;
      term.write(bytes, () => {
        replaying--;
        taken?.();
      });
    },
    onInfo: (info) => {
      isRunning = info.status === "running";
      if (isRunning) onRunning?.();
    },
    onError,
    isFlowControlled,
  });
  const typing = isReadOnly
    ? undefined
    : term.onData((data) => {
        if (isRunning && !replaying) input.write(data);
      });
  return {
    tellSize() {
      const next = `${term.cols}x${term.rows}`;
      if (isReadOnly || !isRunning || next === size) return;
      size = next;
      input.resize(term.cols, term.rows);
    },
    stop() {
      unfollow();
      typing?.dispose();
    },
  };
}
