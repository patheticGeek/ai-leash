import type { HostCheckout } from "@ai-leash/core/host";
import type { GitBranch } from "@ai-leash/core/types";
import { useState } from "react";
import { host } from "@/lib/hostApi";

// A checkout's branches, for one of the checkout pickers: listed by `refresh`,
// which it calls each time it opens (they can change outside the app, so a
// stale list from the last open would be wrong).
export function useGitBranches(checkout: HostCheckout) {
  const [branches, setBranches] = useState<GitBranch[]>([]);
  return {
    branches,
    refresh: () => {
      host.git
        .listBranches(checkout)
        .then((there) => setBranches(there ?? []))
        .catch(() => setBranches([]));
    },
    /** Drop a just-deleted branch from the list without refetching. */
    removeBranch: (name: string) =>
      setBranches((prev) => prev.filter((b) => b.name !== name)),
  };
}
