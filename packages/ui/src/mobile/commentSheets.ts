import { useState } from "react";
import type { PickedLines, TouchReview } from "../panels/touchReview";
import type { OnSheetChange } from "./PhoneSheet";

/** Writing a comment on lines that were picked, and what can be done with one
 * that's there. */
export const COMMENT_SHEETS = [
  "comment",
  "comment-menu",
  /** A page of the one before. */
  "comment-edit",
] as const;
export type CommentSheet = (typeof COMMENT_SHEETS)[number];

/** What opens over a diff. */
export const DIFF_SHEETS = [
  "compare",
  "review",
  "access",
  ...COMMENT_SHEETS,
] as const;
export type DiffSheet = (typeof DIFF_SHEETS)[number];

/** What a screen with lines to comment on needs: `touch` for the lines, the
 * rest for its `CommentSheets`. */
export function useCommenting(
  sheet: string | null,
  onSheetChange: OnSheetChange<CommentSheet>,
) {
  const [picked, setPicked] = useState<PickedLines | null>(null);
  const [commentId, setCommentId] = useState<string | null>(null);
  const touch: TouchReview = {
    picked: sheet === "comment" ? picked : null,
    onPick: (lines) => {
      setPicked(lines);
      // Else they're other lines for what's being written.
      if (sheet !== "comment") onSheetChange("comment");
    },
    onOpenComment: (id) => {
      setCommentId(id);
      onSheetChange("comment-menu");
    },
  };
  return {
    touch,
    sheets: { sheet, onSheetChange, picked, setPicked, commentId },
  };
}
