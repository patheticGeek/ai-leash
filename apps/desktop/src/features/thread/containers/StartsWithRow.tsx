import { StartsWithRow as StartsWithRowView } from "@ai-leash/ui/composer";
import { useQuery } from "@tanstack/react-query";
import { qk } from "@/data/keys";
import { host } from "@/lib/hostApi";

// What the agent starts with in a thread in `checkoutPath` (the primary
// checkout or the worktree picked in the checkout bar), or `null` for a thread
// with no project, which gets only the global sources. Refetched on mount, so
// edits to AGENTS.md / memory / skills show up the next time the screen
// opens. Hidden while loading.
export default function StartsWithRow({
  checkoutPath,
  acpAgentLabel,
}: {
  checkoutPath: string | null;
  // The selected agent's name when it's an ACP agent, else null.
  acpAgentLabel: string | null;
}) {
  const { data } = useQuery({
    queryKey: qk.startingContext(checkoutPath),
    queryFn: () =>
      host.newThread.getStartingContext({
        projectRoot: checkoutPath,
        worktreePath: null,
      }),
    refetchOnMount: "always",
  });
  if (!data) return null;
  return <StartsWithRowView context={data} acpAgentLabel={acpAgentLabel} />;
}
