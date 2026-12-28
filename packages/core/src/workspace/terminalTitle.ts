import type { TerminalEntry, TerminalInfo } from "../types/index.ts";

export interface TerminalTitleParts {
  /** What the shell or a program set (OSC 0/2). */
  osc: string | null;
  activity: Pick<TerminalInfo, "isBusy" | "program" | "cwd">;
  /** What it was called when it was last shown, until the shell says. */
  restored: string | null;
  /** The command it was opened with. */
  command: string | null;
}

/** A terminal's automatic title, most specific first: what the shell or a
 * program set, the program running now, the title it had before (until the new
 * shell says otherwise), the command it was opened with, then the cwd. */
export function terminalTitle(t: TerminalTitleParts): string | undefined {
  return (
    t.osc ||
    (t.activity.isBusy ? t.activity.program : null) ||
    t.restored ||
    t.command ||
    t.activity.cwd ||
    undefined
  );
}

/** What a listed shell is called, as its tab would be: the user's name for it,
 * else its automatic title, else "Terminal N". */
export function listedTerminalTitle(entry: TerminalEntry): string {
  const { isBusy = false, program, cwd } = entry;
  return (
    entry.name ||
    terminalTitle({
      osc: entry.osc ?? null,
      activity: { isBusy, program, cwd },
      restored: entry.title ?? null,
      command: null,
    }) ||
    `Terminal ${entry.number ?? ""}`.trim()
  );
}
