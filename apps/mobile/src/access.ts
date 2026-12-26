import { supports } from "@ai-leash/core/remote";
import type { HostMethods } from "@ai-leash/core/types";
import type { ComputerLink } from "./link/hostLink";

/** Why this phone can't do what needs `method` and Read & write, for the user.
 * Null: it can, or nobody knows yet. */
export function whyNot(
  computer: ComputerLink,
  method: keyof HostMethods,
  /** To do what. */
  what: string,
): string | null {
  const { name, phase, methods, access } = computer;
  if (!supports(computer, method)) {
    return methods || phase === "connected"
      ? `Update AI Leash on ${name} to ${what} from here.`
      : null;
  }
  return access.level === "read_write"
    ? null
    : `This phone can only read. Give it Read & write on ${name}, in Settings > Connectivity.`;
}
