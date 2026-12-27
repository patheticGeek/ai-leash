import type { HostClient } from "@ai-leash/core/host";
import type {
  HostMethods,
  HostTopics,
  TerminalInfo,
  TerminalOutput,
  TerminalState,
} from "@ai-leash/core/types";

// What goes between a terminal on the host and an xterm in an app: a shell's,
// an Action's run or an agent's background terminal (`showRun`).

export type TerminalHost = Pick<
  HostClient<HostMethods, HostTopics>,
  "request" | "subscribe"
>;

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

// Has xterm forget an escape sequence, or a character, that was cut off.
const CANCEL = new Uint8Array([0x18]);

// The marks of xterm.js's own example, which says to keep the high one under
// 500K so that keys are still answered quickly:
// https://xtermjs.org/docs/guides/flowcontrol/
const HIGH_WATERMARK = 100_000;
const LOW_WATERMARK = 10_000;

export interface TerminalReader {
  /** Before anything of it is written: first of all, and when another shell
   * was started in it. */
  onStart?: (state: TerminalState) => void;
  /** What it said, each byte once and in order. `isOld`: it had said that
   * before this began to follow it. A flow-controlled reader calls `taken`,
   * when there is one, once it has taken them in. */
  write: (bytes: Uint8Array, isOld: boolean, taken?: () => void) => void;
  /** For a reader that's a network away from what it follows: it isn't told
   * more while it has more than it can take in, and then only the last of what
   * was said meanwhile, as much as the host keeps. */
  isFlowControlled?: boolean;
  /** After what it had said by then. */
  onInfo: (info: TerminalInfo) => void;
  /** It can't be told of, or no longer: it's gone, say. */
  onError?: (error: unknown) => void;
}

/** Follows a terminal until what this returns is called. One that's gone isn't
 * told of any more: whoever shows it goes on to another, or closes. */
export function followTerminal(
  host: TerminalHost,
  terminalId: string,
  { onStart, write, onInfo, onError, isFlowControlled }: TerminalReader,
): () => void {
  let runId: string | undefined;
  // Just past the last byte written.
  let end = 0;
  // Written and not taken in yet.
  let waiting = 0;
  let isPaused = false;
  let isStopped = false;
  let unsubscribe: (() => void) | undefined;

  const say = (bytes: Uint8Array, isOld: boolean) => {
    if (!isFlowControlled || isOld) return write(bytes, isOld);
    waiting += bytes.length;
    write(bytes, isOld, () => {
      waiting -= bytes.length;
      if (!isPaused || isStopped || waiting >= LOW_WATERMARK) return;
      isPaused = false;
      follow();
    });
    if (waiting <= HIGH_WATERMARK || isPaused) return;
    isPaused = true;
    unsubscribe?.();
    unsubscribe = undefined;
  };

  const take = ({ offset, data }: TerminalOutput, isOld: boolean) => {
    const bytes = fromBase64(data);
    if (offset > end) {
      // What's between was more than the host keeps.
      if (end > 0) say(CANCEL, isOld);
      end = offset;
    }
    const more = bytes.subarray(end - offset);
    if (more.length === 0) return;
    end += more.length;
    say(more, isOld);
  };

  const follow = () => {
    const stop = host.subscribe(
      "terminal",
      { terminalId },
      {
        onState: (state) => {
          const isNew = state.info.runId !== runId;
          if (isNew) {
            runId = state.info.runId;
            end = 0;
            onStart?.(state);
          }
          take(state.output, isNew);
          onInfo(state.info);
        },
        onEvents: (events) => {
          for (const event of events) {
            if (event.type === "output") take(event.output, false);
            else if (event.type === "info") onInfo(event.info);
          }
        },
        onError,
      },
    );
    // What was told at once may have been too much already.
    if (isPaused || isStopped) stop();
    else unsubscribe = stop;
  };
  follow();

  return () => {
    isStopped = true;
    unsubscribe?.();
  };
}

/** Types into a terminal and sizes it, one after the other: two requests that
 * are on their way together can arrive in any order. What's typed meanwhile
 * goes together, and of several sizes the last. */
export function terminalInput(host: TerminalHost, terminalId: string) {
  let typed = "";
  let size: { cols: number; rows: number } | undefined;
  let isSending = false;

  async function send() {
    if (isSending) return;
    isSending = true;
    while (size || typed) {
      if (size) {
        const params = { terminalId, ...size };
        size = undefined;
        // What ran in it may have just ended.
        await host.request("terminals.resize", params).catch(console.error);
      } else {
        const params = { terminalId, text: typed };
        typed = "";
        await host.request("terminals.write", params).catch(console.error);
      }
    }
    isSending = false;
  }

  return {
    write(text: string) {
      typed += text;
      void send();
    },
    resize(cols: number, rows: number) {
      size = { cols, rows };
      void send();
    },
  };
}
