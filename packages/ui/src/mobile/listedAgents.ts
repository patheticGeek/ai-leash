import type { ListedAgent } from "@ai-leash/core/types";

/** Whether it can answer: turned on, and able to. */
export const isUsableListed = ({ isTurnedOff, unavailable }: ListedAgent) =>
  !isTurnedOff && !unavailable;
