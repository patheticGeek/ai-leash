import { CircleAlert, TriangleAlert } from "lucide-react";
import type { StripPart } from "./MessageStrip";

/** What went wrong with the last thing asked for, until it's dismissed. */
export interface Problem {
  text: string;
  // Left out for what stays until the next turn.
  onDismiss?: () => void;
  // What can be done about it.
  action?: { label: string; onClick: () => void };
}

/** Over the whole of it, as the desktop's banner has it. */
export const PROBLEM_TITLE = "Error";

/** Those that stand by the message box, by the sheet that has the rest. */
export const noticeParts = (
  problem: Problem | null,
  blocked: string | undefined,
): StripPart<"error" | "blocked">[] => [
  ...(problem
    ? [
        {
          id: "error" as const,
          icon: CircleAlert,
          iconColor: "error" as const,
          label: problem.text,
        },
      ]
    : []),
  ...(blocked
    ? [
        {
          id: "blocked" as const,
          icon: TriangleAlert,
          iconColor: "warning" as const,
          label: blocked,
        },
      ]
    : []),
];
