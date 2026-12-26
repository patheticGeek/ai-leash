import { HostCallError } from "@ai-leash/core/host";
import { olderApp, supports } from "@ai-leash/core/remote";
import type { ElicitationAnswer } from "@ai-leash/core/types";
import type { MobileConnection } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import type { ComputerHosts } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";

const PHASE = {
  off: "offline",
  connecting: "connecting",
  pairing: "pairing",
  connected: "connected",
  retrying: "retrying",
  refused: "offline",
} as const;

export function connectionOf(computer: ComputerLink): MobileConnection {
  return {
    phase: PHASE[computer.phase],
    hostName: computer.name,
    detail: computer.detail ?? undefined,
    isEncrypted: computer.isEncrypted,
    outdated: computer.outdated ?? undefined,
    // The demo is as new as the app it's in.
    behind:
      (computer.phase === "connected" &&
        !computer.isDemo &&
        olderApp(computer.protocols)) ||
      undefined,
  };
}

/** For a connection that isn't trying by itself any more. */
export const connectAgain = (link: HostLink, computer: ComputerLink) =>
  computer.isDemo ? link.connectDemo() : link.connect(computer.address);

/** Sends the user's answers, and says so when that didn't work. */
export function useAnswers(
  link: HostLink,
  hosts: ComputerHosts,
  computer: ComputerLink | null,
) {
  const showToast = useToast();

  async function send(
    ask: (computer: ComputerLink) => Promise<unknown>,
  ): Promise<void> {
    if (!computer) return;
    try {
      await ask(computer);
    } catch (e) {
      const code = e instanceof HostCallError ? e.code : "not_connected";
      // It was answered already: here, when the first try got through, or
      // elsewhere.
      if (code === "not_found") return;
      const { name } = computer;
      showToast({
        type: "error",
        body:
          code === "not_connected"
            ? `Not connected to ${name}, so your answer wasn't sent.`
            : `Your answer may not have reached ${name}. ${e}`,
      });
    }
  }

  return {
    onAnswerPermission: (
      promptId: string,
      isApproved: boolean,
      feedback?: string,
    ) =>
      send((to) =>
        supports(to, "prompts.answer_permission")
          ? hosts(to.id).host.request("prompts.answer_permission", {
              promptId,
              isApproved,
              feedback,
            })
          : link.send(to.id, {
              type: "answer_permission",
              requestId: promptId,
              approved: isApproved,
            }),
      ),
    onAnswerQuestion: (promptId: string, answer: ElicitationAnswer) =>
      send((to) =>
        supports(to, "prompts.answer_question")
          ? hosts(to.id).host.request("prompts.answer_question", {
              promptId,
              answer,
            })
          : link.send(to.id, {
              type: "answer_elicitation",
              requestId: promptId,
              answer,
            }),
      ),
  };
}
