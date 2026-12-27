import { QUOTAS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import type { AgentQuota } from "@ai-leash/core/types";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";

const NONE: AgentQuota[] = [];

/** How much of its limits each of the computer's agents has used. None from a
 * computer that's too old to say. */
export const useQuotas = (
  { topics }: ComputerHost,
  current: ComputerLink,
): AgentQuota[] =>
  useTopic(topics, QUOTAS, supports(current, "usage") ? {} : null).value ??
  NONE;
