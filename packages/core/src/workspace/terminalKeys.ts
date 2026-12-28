/** The keys of a terminal that a phone's keyboard lacks, or hides. */
export type TerminalKey =
  | "escape"
  | "tab"
  | "up"
  | "down"
  | "left"
  | "right"
  | "home"
  | "end"
  | "pageUp"
  | "pageDown"
  | "/"
  | "-"
  | "|"
  | "~";

export interface TerminalModifiers {
  ctrl: boolean;
  alt: boolean;
}

const CURSOR: Partial<Record<TerminalKey, string>> = {
  up: "A",
  down: "B",
  right: "C",
  left: "D",
  home: "H",
  end: "F",
};

const PAGE: Partial<Record<TerminalKey, number>> = { pageUp: 5, pageDown: 6 };

/** The character Ctrl makes of one. */
function control(char: string): string {
  if (/^[@-_a-z]$/.test(char)) {
    return String.fromCharCode(char.charCodeAt(0) & 0x1f);
  }
  if (char === " ") return "\0";
  if (char === "?") return "\x7f";
  if (char === "/") return "\x1f";
  return char;
}

/** What's sent for text typed with Ctrl or Alt held: they go with its first
 * character. */
export function modifiedText(
  text: string,
  { ctrl, alt }: TerminalModifiers,
): string {
  const [first = "", ...rest] = text;
  return (alt ? "\x1b" : "") + (ctrl ? control(first) : first) + rest.join("");
}

/** What a terminal is sent for a key, as xterm sends it ("PC-Style Function
 * Keys", https://invisible-island.net/xterm/ctlseqs/ctlseqs.html).
 * `isApplicationCursor`: the program asked for the cursor keys' other form. */
export function terminalKeySequence(
  key: TerminalKey,
  modifiers: TerminalModifiers,
  isApplicationCursor: boolean,
): string {
  const { ctrl, alt } = modifiers;
  const code = 1 + (alt ? 2 : 0) + (ctrl ? 4 : 0);
  const cursor = CURSOR[key];
  if (cursor) {
    if (code > 1) return `\x1b[1;${code}${cursor}`;
    return `\x1b${isApplicationCursor ? "O" : "["}${cursor}`;
  }
  const page = PAGE[key];
  if (page) return code > 1 ? `\x1b[${page};${code}~` : `\x1b[${page}~`;
  const char = key === "escape" ? "\x1b" : key === "tab" ? "\t" : key;
  return modifiedText(char, modifiers);
}
