/**
 * Live output of a running shell command. Claude Code streams none: a
 * Bash call's output arrives only with its tool result (no `tool_progress`
 * for Bash, no partial results, nothing in the stream events; probed on
 * SDK 0.3.352 with Claude Code 2.1.352,
 * `playground/sdk-probes/findings/claude-live-shell.md`). What it does
 * offer is the `get_task_output` control request
 * (`SDKControlGetTaskOutputRequest` in `sdk.d.ts`): the last 8 KiB a shell
 * task wrote, "a host polls it while the task runs". A foreground command
 * becomes a task (`task_started`, `task_type: "local_bash"`,
 * `is_backgrounded: false`, with its call's `tool_use_id`) once it has run
 * for about three seconds; a quicker one has no task and its output comes
 * with the result, as before.
 *
 * The SDK's `Query` answers the request as `getTaskOutput(taskId)`, which
 * its type leaves out (only the request and response types are declared),
 * so it is feature-detected.
 */

/** What `get_task_output` answers (`SDKControlGetTaskOutputResponse`). */
export interface TaskOutputRead {
  /** The end of the output (the last 8 KiB), decoded as UTF-8. */
  output: string;
  /** The size of the whole output in bytes. */
  total_bytes: number;
  /** Whether `output` holds only the end of a longer output. */
  truncated: boolean;
}

/**
 * How often a running command's output is read: 500 ms, the interval
 * `claude-agent-acp` 0.118.1 polls the same request at
 * (`background-output.js`, `BACKGROUND_OUTPUT_POLL_MS`). The SDK names none.
 */
export const TASK_OUTPUT_POLL_MS = 500;

/** Marks output skipped because more was written than one read holds. */
export const SKIPPED_OUTPUT = "\n…\n";

/**
 * The bytes at the start of a truncated read that may not be the
 * command's: the 8 KiB cut can split a character, which decodes as U+FFFD
 * (up to 4 bytes).
 */
const CUT_CHARACTER_BYTES = 4;

/**
 * The text a read adds to the `sent` bytes already passed on, or undefined
 * when it adds none yet (or ends in a character still being written). When
 * the read doesn't reach back to `sent`, its whole text follows
 * `SKIPPED_OUTPUT`, since output can only be appended.
 */
export function newOutput(
  read: TaskOutputRead,
  sent: number,
): { text: string; sent: number } | undefined {
  const { output, total_bytes: total, truncated } = read;
  if (total <= sent || output.endsWith("�")) return undefined;
  const bytes = Buffer.from(output, "utf8");
  const added = total - sent;
  const exact = truncated
    ? added <= bytes.length - CUT_CHARACTER_BYTES
    : bytes.length === total;
  if (exact)
    return {
      text: bytes.subarray(bytes.length - added).toString("utf8"),
      sent: total,
    };
  return { text: `${sent ? SKIPPED_OUTPUT : ""}${output}`, sent: total };
}

/**
 * Reads one task's output every `intervalMs` and hands what's new to
 * `publish`, in order. One read runs at a time (a tick during a read is
 * skipped); a failed read is tried again next tick. Claude Code drops a
 * foreground command's output once it ends (the task then reads as empty,
 * `total_bytes: 0`, probed), so a read that holds less than was sent stops
 * the poll: the tool result carries the whole output.
 */
export class TaskOutputPoll {
  private sent = 0;
  private busy = false;
  private stopped = false;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    private readonly read: () => Promise<TaskOutputRead>,
    private readonly publish: (text: string) => void,
    intervalMs = TASK_OUTPUT_POLL_MS,
  ) {
    this.timer = setInterval(() => void this.poll(), intervalMs);
    // A command that runs on mustn't keep the adapter alive.
    this.timer.unref?.();
    void this.poll();
  }

  /** Whether any output was published. */
  get published(): boolean {
    return this.sent > 0;
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
  }

  private async poll(): Promise<void> {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      const read = await this.read();
      if (this.stopped) return;
      if (read.total_bytes < this.sent) {
        this.stop();
        return;
      }
      const next = newOutput(read, this.sent);
      if (!next) return;
      this.sent = next.sent;
      this.publish(next.text);
    } catch {
      // Not readable now (or refused): try again at the next tick.
    } finally {
      this.busy = false;
    }
  }
}

/** Whether a call of the tool `name` runs a shell command (`Bash`). */
export function isShellTool(name: string): boolean {
  return name === "Bash";
}
