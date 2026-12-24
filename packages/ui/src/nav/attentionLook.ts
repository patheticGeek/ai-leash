import type { ThreadAttentionKind } from "@ai-leash/core/workspace";
import { type LucideIcon, QuestionMark, ShieldAlert } from "lucide-react";

// How a thread's need for the user looks and reads, on its row and on its tab
// (`TabStrip`): a shield for an approval, a question mark for a question,
// both in the warning colour.
export const ATTENTION_LOOK: Record<
  ThreadAttentionKind,
  { icon: LucideIcon; label: string }
> = {
  approval: { icon: ShieldAlert, label: "Needs approval" },
  question: { icon: QuestionMark, label: "Has a question" },
};
