import type { GitBranch } from "@ai-leash/core/types";
import { useState } from "react";
import { api } from "@/lib/tauriApi";

// The branches of the repo at `root`, for one of the checkout pickers: listed
// by `refresh`, which it calls each time it opens (they can change outside
// the app, so a stale list from the last open would be wrong).
export function useGitBranches(root: string) {
  const [branches, setBranches] = useState<GitBranch[]>([]);
  return {
    branches,
    refresh: () => {
      api
        .listGitBranches(root)
        .then(setBranches)
        .catch(() => setBranches([]));
    },
    /** Drop a just-deleted branch from the list without refetching. */
    removeBranch: (name: string) =>
      setBranches((prev) => prev.filter((b) => b.name !== name)),
  };
}
