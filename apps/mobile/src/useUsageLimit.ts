import type { ThreadScreenProps } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { whyNot } from "./access";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";

/** What this phone may do about the usage limit a thread waits on, and doing
 * it. What comes of it comes as the thread's own events. */
export function useUsageLimit(
  { host }: ComputerHost,
  current: ComputerLink,
  threadId: string,
): Pick<ThreadScreenProps, "limitActions" | "cannotResume"> {
  const showToast = useToast();
  const [isWorking, setIsWorking] = useState(false);
  const cannotResume = whyNot(current, "usage.resume_now", "resume threads");
  if (cannotResume) return { limitActions: null, cannotResume };
  if (!current.methods) return { limitActions: null };

  async function run(
    method:
      | "usage.resume_at_reset"
      | "usage.resume_now"
      | "usage.dismiss_limit",
  ) {
    setIsWorking(true);
    try {
      await host.request(method, { threadId });
    } catch (e) {
      showToast({ type: "error", body: explain(e) });
    }
    setIsWorking(false);
  }
  return {
    limitActions: {
      onArmAutoResume: () => run("usage.resume_at_reset"),
      onAlreadyReset: () => run("usage.resume_now"),
      onDismiss: () => run("usage.dismiss_limit"),
      isWorking,
    },
  };
}
