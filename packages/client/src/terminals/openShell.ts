import { HostCallError } from "@ai-leash/core/host";
import type { TerminalInfo } from "@ai-leash/core/types";
import {
  type TerminalTitleParts,
  terminalTitle,
} from "@ai-leash/core/workspace";
import {
  followTerminal,
  type TerminalHost,
  terminalInput,
} from "./followTerminal";
import type { RunScreen } from "./showRun";

/** What `openShell` needs of an xterm. */
export interface ShellScreen extends RunScreen {
  onTitleChange: (listener: (title: string) => void) => { dispose: () => void };
}

export interface OpenShellOptions {
  /** Starts the shell at the screen's size: there is none yet, or it went with
   * the AI Leash that ran it (`terminals.start`). */
  start: (size: {
    cols: number;
    rows: number;
  }) => Promise<{ isResumed?: boolean }>;
  onInfo?: (info: TerminalInfo) => void;
  /** What to call it, as the desktop calls its tab, whenever that changes. */
  onTitle?: (title: string | undefined) => void;
  /** What's sent for what's typed. */
  typed?: (data: string) => string;
  /** As a `TerminalReader`'s. */
  isFlowControlled?: boolean;
}

// Has xterm forget all of the shell before.
const RESET = "\x1bc";

/** A shell of the user's in `term`: what it says, what's typed into it and its
 * size. It goes on when this is stopped. */
export function openShell(
  host: TerminalHost,
  term: ShellScreen,
  terminalId: string,
  { start, onInfo, onTitle, typed, isFlowControlled }: OpenShellOptions,
): { tellSize: () => void; stop: () => void } {
  const input = terminalInput(host, terminalId);
  let isRunning = false;
  let isStopped = false;
  // How much of what's being parsed is from before: xterm's answers to what
  // that asks, and the titles it set, are dropped.
  let replaying = 0;
  // Who started the shell answers what it asks at first.
  let isStartedHere = false;
  let isOurs = false;
  let hasBeenTold = false;
  // Once until the shell is told of, so that one which can't be doesn't have
  // it started over and over.
  let canStart = true;
  let size = "";
  const parts: TerminalTitleParts = {
    osc: null,
    activity: {},
    restored: null,
    command: null,
  };
  const retitle = () => onTitle?.(terminalTitle(parts));
  const fail = (error: unknown) => {
    if (isStopped) return;
    const why = error instanceof Error ? error.message : String(error);
    term.write(`\x1b[31m${why}\x1b[0m\r\n`);
  };

  const tellSize = () => {
    const next = `${term.cols}x${term.rows}`;
    if (!isRunning || next === size) return;
    size = next;
    input.resize(term.cols, term.rows);
  };

  let unfollow = () => {};
  const follow = () => {
    unfollow();
    unfollow = followTerminal(host, terminalId, {
      onStart: ({ info }) => {
        if (hasBeenTold) term.write(RESET);
        hasBeenTold = true;
        canStart = true;
        isOurs = isStartedHere;
        isStartedHere = false;
        size = `${info.cols}x${info.rows}`;
        if (!info.title) return;
        parts.restored = info.title;
        retitle();
      },
      write: (bytes, isOld, taken) => {
        if (!isOld || isOurs) return term.write(bytes, taken);
        replaying++;
        term.write(bytes, () => {
          replaying--;
          taken?.();
        });
      },
      onInfo: (info) => {
        isRunning = info.status === "running";
        tellSize();
        onInfo?.(info);
        const { isBusy = false, program, cwd } = info;
        if (isBusy) parts.restored = null;
        const before = parts.activity;
        parts.activity = { isBusy, program, cwd };
        const isSame =
          isBusy === !!before.isBusy &&
          program === before.program &&
          cwd === before.cwd;
        if (!isSame) retitle();
      },
      onError: (error) => {
        const isGone =
          error instanceof HostCallError && error.code === "not_found";
        if (!isGone || !canStart) return fail(error);
        canStart = false;
        isRunning = false;
        start({ cols: term.cols, rows: term.rows }).then(({ isResumed }) => {
          if (isStopped) return;
          isStartedHere = !isResumed;
          follow();
        }, fail);
      },
      isFlowControlled,
    });
  };

  const titles = term.onTitleChange((title) => {
    const trimmed = title.trim();
    if (replaying || !trimmed) return;
    parts.osc = trimmed;
    parts.restored = null;
    retitle();
  });
  const typing = term.onData((data) => {
    if (isRunning && !replaying) input.write(typed ? typed(data) : data);
  });
  follow();

  return {
    tellSize,
    stop() {
      isStopped = true;
      unfollow();
      titles.dispose();
      typing.dispose();
    },
  };
}
