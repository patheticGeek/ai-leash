import { supports } from "@ai-leash/core/remote";
import type { HostMethods } from "@ai-leash/core/types";
import type { ComputerLink } from "./link/hostLink";

/** Why this computer has nothing for what needs `method`, for the user. Null:
 * it has, or nobody knows yet. */
export function whyTooOld(
  computer: ComputerLink,
  method: keyof HostMethods,
  /** To do what. */
  what: string,
): string | null {
  const { name, phase, methods } = computer;
  return !supports(computer, method) && (methods || phase === "connected")
    ? `Update AI Leash on ${name} to ${what} from here.`
    : null;
}

/** Why this phone can't do what needs `method` and Read & write, for the user.
 * Null: it can, or nobody knows yet. */
export function whyNot(
  computer: ComputerLink,
  method: keyof HostMethods,
  /** To do what. */
  what: string,
): string | null {
  const { name, access } = computer;
  if (!supports(computer, method)) return whyTooOld(computer, method, what);
  return access.level === "read_write"
    ? null
    : `This phone can only read. Give it Read & write on ${name}, in Settings > Connectivity.`;
}

/** What the computer lets this phone do. Undefined while that isn't known: it
 * hasn't said yet, or what it said went with a refusal. */
export const knownAccess = ({
  phase,
  methods,
  access,
}: ComputerLink): "read" | "read_write" | undefined =>
  phase === "connected" || (methods && phase !== "off" && phase !== "refused")
    ? access.level
    : undefined;

/** Why this computer has no Actions for the phone. */
export const whyNoActions = (computer: ComputerLink) =>
  whyTooOld(computer, "actions.run", "see its Actions") ?? undefined;

/** Why this computer has no terminals for the phone. */
export const whyNoTerminals = (computer: ComputerLink) =>
  whyTooOld(computer, "terminals.stop", "see its terminals") ?? undefined;
