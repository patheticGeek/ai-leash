import type { ThreadScreenProps } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { whyNot } from "./access";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";

/** What this phone may do about the usage limit a thread waits on, and doing
 * it. What comes of it comes as the thread's own events. */
export function useUsageLimit(
  host: ThreadHost,
  current: ComputerLink,
  threadId: string,
): Pick<ThreadScreenProps, "limitActions" | "cannotResume"> {
  const { usage } = host.api;
  const showToast = useToast();
  const [isWorking, setIsWorking] = useState(false);
  const cannotResume = whyNot(current, "usage", "resume threads");
  if (cannotResume) return { limitActions: null, cannotResume };
  if (!current.features) return { limitActions: null };

  async function run(work: (threadId: string) => Promise<void>) {
    setIsWorking(true);
    try {
      await work(threadId);
    } catch (e) {
      showToast({ type: "error", body: messageOf(e) });
    }
    setIsWorking(false);
  }
  return {
    limitActions: {
      onArmAutoResume: () => run(usage.resumeAtReset),
      onAlreadyReset: () => run(usage.resumeNow),
      onDismiss: () => run(usage.dismissLimit),
      isWorking,
    },
  };
}
