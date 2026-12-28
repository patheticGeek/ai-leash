/** What's open over a shell's screen: its ⋯, and the form that names it. */
export const TERMINAL_SHEETS = ["menu", "rename", "access"] as const;
export type TerminalSheet = (typeof TERMINAL_SHEETS)[number];
