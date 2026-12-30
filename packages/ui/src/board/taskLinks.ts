import { linkProblem } from "@ai-leash/core/text";

// A task's own ID and its links as they're typed.
export interface TaskLinkDraft {
  label: string;
  issueUrl: string;
  pullRequestUrl: string;
}

export const NO_LINKS: TaskLinkDraft = {
  label: "",
  issueUrl: "",
  pullRequestUrl: "",
};

export type LinkField = keyof TaskLinkDraft;

// Why it can't be saved like that.
export const linkProblemOf = (field: LinkField, text: string) =>
  field === "label" ? undefined : linkProblem(text);

export const hasLinkProblem = ({ issueUrl, pullRequestUrl }: TaskLinkDraft) =>
  [issueUrl, pullRequestUrl].some((url) => linkProblem(url) !== undefined);
