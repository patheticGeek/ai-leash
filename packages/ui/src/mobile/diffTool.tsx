import type { ReviewFiles } from "@ai-leash/core/types";
import { Icon } from "@astryxdesign/core/Icon";
import { FileDiff } from "lucide-react";
import type { PanelRow } from "../panels/PanelRows";

/** The Diff row of a Tools sheet. */
export interface DiffTool {
  // Undefined until it's known.
  diff: ReviewFiles | undefined;
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

export const filesChanged = ({ files }: ReviewFiles) =>
  files.length === 1 ? "1 file" : `${files.length} files`;

function summaryOf(diff: DiffTool["diff"]): string {
  if (diff === undefined) return "What changed in its checkout";
  if (diff.isNotARepository) return "Not a git repository";
  if (diff.files.length === 0) return "No changes";
  const additions = diff.files.reduce((n, f) => n + f.additions, 0);
  const deletions = diff.files.reduce((n, f) => n + f.deletions, 0);
  return `${filesChanged(diff)} +${additions} −${deletions}`;
}

export const diffToolRow = ({ diff, cannotOpen }: DiffTool): PanelRow => ({
  id: "diff",
  label: "Diff",
  description: cannotOpen ?? summaryOf(diff),
  startContent: <Icon icon={FileDiff} color="secondary" />,
  isDisabled: cannotOpen !== undefined,
});
