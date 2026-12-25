import type { ProjectActionsProps } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { whyNot } from "./access";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { goBackFrom, sheetDepth, whereIsIt } from "./useScreen";

/** What the user can do to a project, from its row: which of it this phone may,
 * and doing it. */
export function useProjectActions({
  host,
  current,
  projectId,
  onMention,
}: {
  host: ThreadHost;
  current: ComputerLink;
  projectId: string | null;
  /** Left out where no thread can be mentioned. */
  onMention: ((threadId: string) => void) | undefined;
}): ProjectActionsProps {
  const showToast = useToast();
  const [isRemoving, setIsRemoving] = useState(false);
  const why = whyNot(current, "board", "remove projects");
  const own = current.threads.find(
    (t) => t.isBoard && t.projectId === projectId,
  );

  async function remove(id: string) {
    const place = whereIsIt();
    setIsRemoving(true);
    try {
      await host.api.board.removeProject(id);
      host.drafts.forget({ projectId: id });
    } catch (e) {
      showToast({ type: "error", body: messageOf(e) });
    }
    setIsRemoving(false);
    goBackFrom(place, sheetDepth());
  }

  return {
    isRemoving,
    reason:
      why ??
      (current.features === null
        ? `There's no connection to ${current.name} yet.`
        : undefined),
    onMention: own && onMention && (() => onMention(own.id)),
    onRemove:
      projectId !== null && current.features !== null && !why
        ? () => void remove(projectId)
        : undefined,
  };
}
