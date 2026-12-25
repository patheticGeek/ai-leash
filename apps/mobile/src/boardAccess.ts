import { whyNot, whyTooOld } from "./access";
import type { ComputerLink } from "./link/hostLink";

/** What this phone may do with the computer's boards. */
export function boardAccess(computer: ComputerLink) {
  const isKnown = computer.features !== null;
  const cannotOpen =
    whyTooOld(computer, "board", "see its boards") ?? undefined;
  return {
    /** They can be asked for. */
    isOn: isKnown && !cannotOpen,
    cannotOpen,
    cannotChange:
      whyNot(computer, "board", "change its tasks") ??
      (isKnown ? undefined : `There's no connection to ${computer.name} yet.`),
  };
}

export const projectNameOf = ({ projects }: ComputerLink, projectId: string) =>
  projects.find((p) => p.id === projectId)?.name ?? "Project";
