// The shells the user opens on the demo's computer: enough of one to type into.
// Made up, as all of the demo.

import type { TerminalState } from "@ai-leash/core/types";
import { notFound } from "./demoPart";

const FOLDER = "~/code/studio";
const PROMPT = `\x1b[32m${FOLDER}\x1b[0m $ `;

/** What its few commands say. */
const SAYS: Record<string, string> = {
  ls: "AGENTS.md  package.json  public  src\r\n",
  pwd: "/home/demo/code/studio\r\n",
  "git status": "On branch main\r\nnothing to commit, working tree clean\r\n",
};

interface DemoShell {
  text: string;
  /** What's typed at the prompt. */
  line: string;
  title?: string;
  cols: number;
  rows: number;
  runId: string;
  startedAt: number;
  hasExited: boolean;
}

function type(shell: DemoShell, char: string) {
  if (char === "\r") {
    const command = shell.line.trim();
    shell.line = "";
    if (command === "exit") {
      shell.hasExited = true;
      shell.text += "\r\n\x1b[2m[process exited]\x1b[0m\r\n";
      return;
    }
    const [name] = command.split(" ");
    const said = command
      ? (SAYS[command] ?? `sh: ${name}: command not found\r\n`)
      : "";
    shell.text += `\r\n${said}${PROMPT}`;
  } else if (char === "\x7f") {
    if (!shell.line) return;
    shell.line = shell.line.slice(0, -1);
    shell.text += "\b \b";
  } else if (char === "\x03") {
    shell.line = "";
    shell.text += `^C\r\n${PROMPT}`;
  } else if (char >= " ") {
    shell.line += char;
    shell.text += char;
  }
}

export function demoShells(now: () => number) {
  const shells = new Map<string, DemoShell>();
  let made = 0;

  const find = (terminalId: string) => {
    const shell = shells.get(terminalId);
    if (!shell) throw notFound("That terminal is gone.");
    return shell;
  };

  return {
    start(terminalId: string, cols: number, rows: number) {
      const shell = shells.get(terminalId);
      if (shell && !shell.hasExited) {
        Object.assign(shell, { cols, rows });
        return { isResumed: true };
      }
      shells.set(terminalId, {
        text: PROMPT,
        line: "",
        title: shell?.title,
        cols,
        rows,
        runId: `demo-shell-${++made}`,
        startedAt: now(),
        hasExited: false,
      });
      return { isResumed: false };
    },
    write(terminalId: string, text: string) {
      const shell = find(terminalId);
      // It has no cursor to move.
      if (text.startsWith("\x1b")) return;
      for (const char of text) if (!shell.hasExited) type(shell, char);
    },
    resize(terminalId: string, cols: number, rows: number) {
      Object.assign(find(terminalId), { cols, rows });
    },
    rename(terminalId: string, title: string) {
      find(terminalId).title = title || undefined;
    },
    close(terminalId: string) {
      shells.delete(terminalId);
    },
    /** How one is, if it's a shell. */
    stateOf(
      terminalId: string,
      said: (text: string) => TerminalState["output"],
    ): TerminalState | undefined {
      const shell = shells.get(terminalId);
      if (!shell) return undefined;
      const { text, title, cols, rows, runId, startedAt, hasExited } = shell;
      return {
        info: {
          title,
          status: hasExited ? "exited" : "running",
          runId,
          startedAt,
          cols,
          rows,
          cwd: FOLDER,
        },
        output: said(text),
      };
    },
    forget: () => shells.clear(),
  };
}
