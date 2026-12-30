import type { ProjectActionsProps } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { whyNot } from "./access";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";
import { goBackFrom, sheetDepth, whereIsIt } from "./useScreen";

/** What the user can do to a project, from its row: which of it this phone may,
 * and doing it. */
export function useProjectActions({
  computer: { host, drafts },
  current,
  lists: { all },
  projectId,
  onMention,
}: {
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  projectId: string | null;
  /** Left out where no thread can be mentioned. */
  onMention: ((threadId: string) => void) | undefined;
}): ProjectActionsProps {
  const showToast = useToast();
  const [isRemoving, setIsRemoving] = useState(false);
  const why = whyNot(current, "projects.remove", "remove projects");
  const own = all.threads.find((t) => t.isBoard && t.projectId === projectId);

  async function remove(id: string) {
    const place = whereIsIt();
    setIsRemoving(true);
    try {
      await host.request("projects.remove", { projectId: id });
      drafts.forget({ projectId: id });
    } catch (e) {
      showToast({ type: "error", body: explain(e) });
    }
    setIsRemoving(false);
    goBackFrom(place, sheetDepth());
  }

  return {
    isRemoving,
    reason:
      why ??
      (current.methods === null
        ? `There's no connection to ${current.name} yet.`
        : undefined),
    onMention: own && onMention && (() => onMention(own.id)),
    onRemove:
      projectId !== null && current.methods !== null && !why
        ? () => void remove(projectId)
        : undefined,
  };
}
