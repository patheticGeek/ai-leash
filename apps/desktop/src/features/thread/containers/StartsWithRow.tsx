import type { CheckoutRef } from "@ai-leash/core/types";
import { StartsWithRow as StartsWithRowView } from "@ai-leash/ui/composer";
import { useQuery } from "@tanstack/react-query";
import { qk } from "@/data/keys";
import { useProject } from "@/data/projects";
import { host } from "@/lib/host";

// What the agent starts with in a new thread of `projectRoot`, in its primary
// checkout or the worktree picked in the checkout bar; `null` for a thread
// with no project, which gets only the global sources. Refetched on mount, so
// edits to AGENTS.md / memory / skills show up the next time the screen
// opens. Hidden while loading.
export default function StartsWithRow({
  projectRoot,
  worktreePath,
  acpAgentLabel,
}: {
  projectRoot: string | null;
  worktreePath: string | null;
  // The selected agent's name when it's an ACP agent, else null.
  acpAgentLabel: string | null;
}) {
  const project = useProject(projectRoot ?? undefined);
  const checkout: CheckoutRef = {
    projectId: project?.id,
    worktreePath: worktreePath ?? undefined,
  };
  const { data } = useQuery({
    queryKey: qk.startingContext(checkout),
    queryFn: () => host.request("composer.starting_context", checkout),
    refetchOnMount: "always",
  });
  if (!data) return null;
  return <StartsWithRowView context={data} acpAgentLabel={acpAgentLabel} />;
}
