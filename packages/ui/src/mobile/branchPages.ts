/** A branch, which is made off `base` unless that's null. */
export interface BranchPick {
  branch: string;
  base: string | null;
}

/** The pages a new branch's form leads to: what it's made off, and one there is
 * already instead of a new one. */
export const BRANCH_PAGES = ["base", "branch"] as const;
export type BranchPage = (typeof BRANCH_PAGES)[number];

export const isBranchPage = (sheet: string | null): sheet is BranchPage =>
  BRANCH_PAGES.some((page) => page === sheet);

export const BRANCH_PAGE_TITLES: Record<BranchPage, string> = {
  base: "Base branch",
  branch: "Existing branch",
};
