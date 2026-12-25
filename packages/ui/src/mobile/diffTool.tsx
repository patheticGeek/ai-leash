import type { HostDiff } from "@ai-leash/core/host";
import { FileDiff } from "lucide-react";
import { DiffCounts } from "./DiffCounts";
import type { PhoneRow } from "./PhoneRows";

/** The Diff row of a Tools sheet. */
export interface DiffTool {
  // Undefined until it's known, null when git doesn't know the folder.
  diff: HostDiff | null | undefined;
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

export const filesChanged = ({ files }: HostDiff) =>
  files.length === 1 ? "1 file" : `${files.length} files`;

const sum = (diff: HostDiff, which: "additions" | "deletions") =>
  diff.files.reduce((n, file) => n + file[which], 0);

function summaryOf(diff: DiffTool["diff"]): string | undefined {
  if (diff === undefined) return undefined;
  if (diff === null) return "Not a git repository";
  if (diff.files.length === 0) return "No changes";
  return `+${sum(diff, "additions")} −${sum(diff, "deletions")}`;
}

/** All that changed, on one line. */
export const diffSummary = (diff: HostDiff) =>
  `${filesChanged(diff)} · ${summaryOf(diff)}`;

export const diffToolRow = ({ diff, cannotOpen }: DiffTool): PhoneRow => ({
  id: "diff",
  label: "Diff",
  description: cannotOpen,
  ...(!cannotOpen && diff && diff.files.length > 0
    ? {
        endContent: (
          <DiffCounts
            additions={sum(diff, "additions")}
            deletions={sum(diff, "deletions")}
          />
        ),
      }
    : { value: cannotOpen ? undefined : summaryOf(diff) }),
  icon: FileDiff,
  hasChevron: cannotOpen === undefined,
  isDisabled: cannotOpen !== undefined,
});
