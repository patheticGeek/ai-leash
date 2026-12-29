import type { FinishConfirmation } from "@ai-leash/core/types";

type Loss = Pick<FinishConfirmation, "uncommitted" | "unmergedCommits">;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// What a worktree has that isn't anywhere else, in words.
export const lossParts = ({ uncommitted, unmergedCommits }: Loss) =>
  [
    {
      text: plural(uncommitted.length, "uncommitted file", "uncommitted files"),
      lines: uncommitted,
    },
    {
      text: `${plural(unmergedCommits.length, "commit", "commits")} not merged anywhere`,
      lines: unmergedCommits,
    },
  ].filter(({ lines }) => lines.length > 0);

export const losesWork = (loss: Loss) => lossParts(loss).length > 0;

export const lossText = (loss: Loss) =>
  lossParts(loss)
    .map(({ text }) => text)
    .join(" and ");
