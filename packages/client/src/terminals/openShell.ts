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

interface Disposable {
  dispose: () => void;
}

/** Which sequence, as xterm's parser takes it. */
interface SequenceId {
  prefix?: string;
  intermediates?: string;
  final: string;
}

/** What `openShell` needs of an xterm. */
export interface ShellScreen extends RunScreen {
  resize: (cols: number, rows: number) => void;
  /** xterm's: to keep it from answering what a program asks while another
   * client does. */
  parser?: {
    registerCsiHandler: (id: SequenceId, handle: () => boolean) => Disposable;
    registerDcsHandler: (id: SequenceId, handle: () => boolean) => Disposable;
    registerOscHandler: (
      ident: number,
      handle: (data: string) => boolean,
    ) => Disposable;
  };
}

export interface ShellSize {
  cols: number;
  rows: number;
}

export interface OpenShellOptions {
  /** This client's own name to the host, so that it knows whose size a shell
   * has (`TerminalInfo.sizedBy`). */
  viewer: string;
  /** The size that fits where the shell is shown, while that can be measured. */
  measure: () => ShellSize | undefined;
  /** Starts the shell at `size`: there is none yet, or it went with the AI
   * Leash that ran it (`terminals.start`). */
  start: (size: ShellSize) => Promise<{ isResumed?: boolean }>;
  onInfo?: (info: TerminalInfo) => void;
  /** What to call it unless the user named it, as the desktop calls its tab,
   * whenever that changes. */
  onTitle?: (title: string | undefined) => void;
  /** The command it was opened with, which can be its title. */
  command?: string | null;
  /** What's sent for what's typed. */
  typed?: (data: string) => string;
  /** As a `TerminalReader`'s. */
  isFlowControlled?: boolean;
}

export interface OpenedShell {
  /** Where it's shown changed its size. */
  refit: () => void;
  /** The user opened it, or came back to it: it takes this client's size. */
  claim: () => void;
  stop: () => void;
}

// Has xterm forget all of the shell before.
const RESET = "\x1bc";

// What a program asks its terminal, which xterm answers by typing.
const QUERIES: SequenceId[] = [
  { final: "c" },
  { prefix: ">", final: "c" },
  { final: "n" },
  { prefix: "?", final: "n" },
  { intermediates: "$", final: "p" },
  { prefix: "?", intermediates: "$", final: "p" },
  { prefix: ">", final: "q" },
];
// Its colours, asked with a `?` where one would be set.
const COLOR_OSCS = [4, 10, 11, 12];

/** A shell of the user's in `term`: what it shows, what's typed into it and its
 * size. It goes on when this is stopped.
 *
 * A shell has one size, that of the client that typed in it or opened it last.
 * The others show it at that size. */
export function openShell(
  host: TerminalHost,
  term: ShellScreen,
  terminalId: string,
  {
    viewer,
    measure,
    start,
    onInfo,
    onTitle,
    command = null,
    typed,
    isFlowControlled,
  }: OpenShellOptions,
): OpenedShell {
  const input = terminalInput(host, terminalId);
  let isRunning = false;
  let isStopped = false;
  // How much of what's being parsed is from before: xterm's answers to what
  // that asks are dropped.
  let replaying = 0;
  // Who started the shell answers what it asks at first.
  let isStartedHere = false;
  let isOurs = false;
  let hasBeenTold = false;
  // Once until the shell is told of, so that one which can't be doesn't have
  // it started over and over.
  let canStart = true;
  // Whether it has this client's size, or nobody's in particular.
  let isMine = false;
  // Opened and not yet at this client's size.
  let isWanted = true;
  // The size and whose it is, as the host last said.
  let said = "";
  const parts: TerminalTitleParts = {
    osc: null,
    activity: {},
    restored: null,
    command,
  };
  const retitle = () => onTitle?.(terminalTitle(parts));
  const fail = (error: unknown) => {
    if (isStopped) return;
    const why = error instanceof Error ? error.message : String(error);
    term.write(`\x1b[31m${why}\x1b[0m\r\n`);
  };

  // The size this client last asked for.
  let asked = "";
  const tell = ({ cols, rows }: ShellSize) => {
    if (term.cols !== cols || term.rows !== rows) term.resize(cols, rows);
    const next = `${cols}x${rows}`;
    if (next === asked) return;
    asked = next;
    input.resize(cols, rows, viewer);
  };
  const claim = () => {
    isWanted = true;
    const size = measure();
    if (!isRunning || !size) return;
    isWanted = false;
    // Another may have sized it since.
    if (!isMine) asked = "";
    isMine = true;
    tell(size);
  };
  const refit = () => {
    if (isWanted) return claim();
    if (!isMine) return;
    const size = measure();
    if (!size) return;
    // Before there is a shell, the size is the one to start it with.
    if (isRunning) tell(size);
    else term.resize(size.cols, size.rows);
  };

  const follow = () => {
    unfollow();
    unfollow = followTerminal(host, terminalId, {
      onStart: ({ info }) => {
        if (hasBeenTold) term.write(RESET);
        hasBeenTold = true;
        canStart = true;
        isOurs = isStartedHere;
        isStartedHere = false;
        said = "";
        // What it was last titled, until something here says better.
        if (!info.title) return;
        parts.restored = info.title;
        retitle();
      },
      onSize: ({ cols, rows, sizedBy }) => {
        const next = `${cols}x${rows} ${sizedBy}`;
        if (next === said) return;
        said = next;
        isMine = sizedBy === undefined || sizedBy === viewer;
        if (sizedBy === viewer) {
          // Not what's still on its way, asked after this.
          asked ||= `${cols}x${rows}`;
          return;
        }
        asked = `${cols}x${rows}`;
        // After what was said at the size before.
        term.write("", () => {
          if (!isStopped) term.resize(cols, rows);
        });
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
        // Opened: it takes this size, once what it shows is in.
        if (isWanted && isRunning) {
          term.write("", () => {
            if (!isStopped && isWanted) claim();
          });
        }
        onInfo?.(info);
        const { isBusy = false, program, cwd, osc = null } = info;
        const before = { osc: parts.osc, ...parts.activity };
        parts.osc = osc;
        parts.activity = { isBusy, program, cwd };
        if (isBusy || osc) parts.restored = null;
        const isSame =
          osc === before.osc &&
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
        const size = measure() ?? { cols: term.cols, rows: term.rows };
        term.resize(size.cols, size.rows);
        isMine = true;
        isWanted = false;
        asked = `${size.cols}x${size.rows}`;
        start(size).then(({ isResumed }) => {
          if (isStopped) return;
          isStartedHere = !isResumed;
          // One that was there has its own size still.
          isWanted = !!isResumed;
          follow();
        }, fail);
      },
      isFlowControlled,
    });
  };
  let unfollow = () => {};

  const muted = () => !isMine;
  const { parser } = term;
  const handlers = parser
    ? [
        ...QUERIES.map((id) => parser.registerCsiHandler(id, muted)),
        parser.registerDcsHandler({ intermediates: "$", final: "q" }, muted),
        ...COLOR_OSCS.map((ident) =>
          parser.registerOscHandler(
            ident,
            (data) => muted() && data.split(";").includes("?"),
          ),
        ),
      ]
    : [];
  const typing = term.onData((data) => {
    if (!isRunning || replaying) return;
    // Typing here gives the shell this size.
    if (!isMine) claim();
    input.write(typed ? typed(data) : data);
  });
  follow();

  return {
    refit,
    claim,
    stop() {
      isStopped = true;
      unfollow();
      typing.dispose();
      for (const handler of handlers) handler.dispose();
    },
  };
}
