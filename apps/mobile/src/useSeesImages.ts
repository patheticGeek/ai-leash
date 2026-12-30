import { useCallback } from "react";
import type { ComputerHost } from "./link/computerHosts";
import { useRead } from "./useRead";

/** Whether a model takes images: asked while there are images to send, and
 * again each time that turns on (`useSeesImages` on the desktop). Undefined
 * until the computer says, or when it can't. */
export function useSeesImages(
  { host }: ComputerHost,
  agent: string,
  model: string,
  isAsked: boolean,
): boolean | undefined {
  const read = useCallback(
    () => host.request("agents.sees_images", { agent, model }),
    [host, agent, model],
  );
  const { value } = useRead(
    `${agent}\n${model}`,
    isAsked && agent !== "" && model !== "" ? read : null,
  );
  return value?.seesImages;
}
