import type { DiffRow } from "@ai-leash/core/workspace";

/** Lines a new comment is to be about, as rows of what shows of their file. */
export interface PickedLines {
  path: string;
  rows: readonly DiffRow[];
  // The first and the last.
  from: number;
  to: number;
}

/** On the phone, comments are written in a sheet of the screen's rather than
 * between the lines. */
export interface TouchReview {
  // They stay lit while their comment is written.
  picked: PickedLines | null;
  onPick: (lines: PickedLines) => void;
  onOpenComment: (id: string) => void;
}
