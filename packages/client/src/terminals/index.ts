// @ai-leash/client/terminals: following what runs in a host's terminal
// (`followTerminal`), typing into and sizing it (`terminalInput`), showing an
// Action's run or an agent's background terminal in an xterm (`showRun`), and
// when to refit one (`watchTerminalSize`).

export type { TerminalHost, TerminalReader } from "./followTerminal";
export { followTerminal, terminalInput } from "./followTerminal";
export type { RunScreen, ShowRunOptions } from "./showRun";
export { showRun } from "./showRun";
export { watchTerminalSize } from "./watchTerminalSize";
