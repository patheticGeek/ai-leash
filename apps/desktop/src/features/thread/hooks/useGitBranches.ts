import type { CheckoutRef, GitBranch } from "@ai-leash/core/types";
import { useState } from "react";
import { listBranches } from "@/data/git";

// The branches one of the checkout pickers offers: listed by `refresh`, which
// it calls each time it opens (they can change outside the app, so a stale
// list from the last open would be wrong).
export function useGitBranches(checkout: CheckoutRef) {
  const [branches, setBranches] = useState<GitBranch[]>([]);
  return {
    branches,
    refresh: () => {
      listBranches(checkout)
        .then(setBranches)
        .catch(() => setBranches([]));
    },
    /** Drop a just-deleted branch from the list without refetching. */
    removeBranch: (name: string) =>
      setBranches((prev) => prev.filter((b) => b.name !== name)),
  };
}
