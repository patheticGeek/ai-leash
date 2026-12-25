import type { ComputerLink } from "./link/hostLink";

/** Why the computer hasn't what `feature` is, for the user. Null: it has, or
 * nobody knows yet. */
export const whyTooOld = (
  { name, phase, features }: ComputerLink,
  feature: string,
  /** To do what. */
  what: string,
): string | null =>
  (features ? !features.includes(feature) : phase === "connected")
    ? `Update AI Leash on ${name} to ${what} from here.`
    : null;

/** Why this phone can't do what needs `feature` and Read & write, for the user.
 * Null: it can, or nobody knows yet. */
export function whyNot(
  computer: ComputerLink,
  feature: string,
  /** To do what. */
  what: string,
): string | null {
  const tooOld = whyTooOld(computer, feature, what);
  if (tooOld) return tooOld;
  const { name, features, access } = computer;
  return features && access.level !== "read_write"
    ? `This phone can only read. Give it Read & write on ${name}, in Settings > Connectivity.`
    : null;
}

/** Whether what to change can go with a plan that's turned down: an older
 * computer would lose it. */
export const takesPlanFeedback = ({ features }: ComputerLink): boolean =>
  features?.includes("plan_feedback") === true;
