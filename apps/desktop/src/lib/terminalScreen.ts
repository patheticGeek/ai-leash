import { SerializeAddon } from "@xterm/addon-serialize";
import type { IMarker, Terminal } from "@xterm/xterm";

/** What a terminal shows, to be saved: a snapshot of its lines with their
 * colours, no cursor moves. Not the shell's raw output: replayed at another
 * size, a prompt theme's raw redraws land in the wrong place and their erases
 * wipe the lines above. */
export function terminalScreen(term: Terminal) {
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  const exclude = { excludeAltBuffer: true, excludeModes: true };
  // The line the cursor was on (`markRest`). Only its number while a full-screen
  // program is open, as a marker would go with that. The lines behind it stay as
  // they are.
  let rest: IMarker | number | null = null;
  term.buffer.onBufferChange(({ baseY, cursorY }) => {
    if (typeof rest !== "number") return;
    rest = term.registerMarker(rest - baseY - cursorY);
  });

  return {
    /** The beginning of what it shows is missing: what comes from here on goes
     * below the screen that was saved last, which has it. */
    markRest() {
      const { active, normal } = term.buffer;
      const isBehind = active.type === "alternate";
      rest = isBehind ? normal.baseY + normal.cursorY : term.registerMarker(0);
    },
    /** All there is to it is there again. */
    startOver() {
      rest = null;
    },
    /** Its last lines, and those since `markRest`. They're all it shows once
     * that's cleared, or further back than the scrollback goes. */
    read(scrollback: number): { text: string; rest?: string } {
      const text = serializer.serialize({ scrollback, ...exclude });
      if (typeof rest === "number") return { text, rest: "" };
      if (rest === null || rest.isDisposed) return { text };
      const end = term.buffer.normal.length - 1;
      const range = { start: rest, end };
      return { text, rest: serializer.serialize({ range, ...exclude }) };
    },
  };
}
