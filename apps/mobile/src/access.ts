import type { ComputerLink } from "./link/hostLink";

/** Why this phone can't do what needs `feature` and Read & write, for the user.
 * Null: it can, or nobody knows yet. */
export function whyNot(
  { name, phase, features, access }: ComputerLink,
  feature: string,
  /** To do what. */
  what: string,
): string | null {
  if (features ? !features.includes(feature) : phase === "connected") {
    return `Update AI Leash on ${name} to ${what} from here.`;
  }
  return features && access.level !== "read_write"
    ? `This phone can only read. Give it Read & write on ${name}, in Settings > Connectivity.`
    : null;
}
