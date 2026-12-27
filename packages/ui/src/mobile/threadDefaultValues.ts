import type { Agent, ThreadPick } from "@ai-leash/core/types";
import {
  threadDefaultModelName,
  threadDefaultOffers,
} from "@ai-leash/core/workspace";
import { permissionName } from "./messageOptions";

/** Who can answer, for what's picked of a thread type. */
export interface ThreadDefaultAgents {
  // The agents that are turned on, with what each offers.
  offered: readonly Agent[];
  defaultAgent: { id: string; name: string } | undefined;
}

const pickedName = (
  options: readonly { value: string; name: string }[],
  value: string | undefined,
) => options.find((o) => o.value === value)?.name ?? value;

/** What a thread type's model, effort and permission are, as words. */
export function threadDefaultValues(
  pick: ThreadPick,
  { offered, defaultAgent }: ThreadDefaultAgents,
) {
  const { effort, modes } = threadDefaultOffers(
    pick,
    offered,
    defaultAgent?.id,
  );
  const model = threadDefaultModelName(pick, offered, defaultAgent?.name);
  const agent = offered.find((a) => a.id === pick.agent);
  return {
    // As the message box says it, when the model's name alone doesn't say
    // whose it is.
    model: pick.model && agent ? `${model} · ${agent.name}` : model,
    effort: effort && (pickedName(effort, pick.effort) ?? "Default effort"),
    permission: modes
      ? (pickedName(modes, pick.mode) ?? "Default mode")
      : (permissionName(pick.permission ?? "ask_first") ?? ""),
  };
}
