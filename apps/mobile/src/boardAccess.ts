import { supports } from "@ai-leash/core/remote";
import { whyNot } from "./access";
import type { ComputerLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";

/** What this phone may do with the computer's boards. */
export function boardAccess(computer: ComputerLink) {
  const isKnown = computer.methods !== null;
  const isOn = supports(computer, "board");
  const cannotOpen =
    !isOn && (isKnown || computer.phase === "connected")
      ? `Update AI Leash on ${computer.name} to see its boards from here.`
      : undefined;
  return {
    /** They can be asked for. */
    isOn,
    /** It's from before tasks had an ID and links of their own, and could be
     * dropped or finished together. */
    isOldHost: !supports(computer, "board.finish_tasks"),
    cannotOpen,
    cannotChange:
      whyNot(computer, "board.create_task", "change its tasks") ??
      (isKnown ? undefined : `There's no connection to ${computer.name} yet.`),
  };
}

export const projectNameOfBoard = (
  { listed }: ComputerLists,
  projectId: string,
) => listed.projects.find((p) => p.id === projectId)?.name ?? "Project";
