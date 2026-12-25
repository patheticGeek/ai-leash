import type { HostApi } from "@ai-leash/core/host";
import { useEffect, useState } from "react";

/** Whether the model that answers the thread can see images, asked once there
 * are images to send and again when the model changes (`useModelVision` on
 * the desktop). Null until the computer says, or when it can't. */
export function useSeesImages(
  api: HostApi,
  threadId: string,
  model: string | null,
  isAsked: boolean,
): boolean | null {
  const asked = isAsked ? `${threadId}\n${model ?? ""}` : null;
  const [answer, setAnswer] = useState<{
    asked: string;
    sees: boolean | null;
  } | null>(null);
  useEffect(() => {
    if (asked === null) return;
    let isLive = true;
    api.compose.seesImages(threadId, null).then(
      (sees) => {
        if (isLive) setAnswer({ asked, sees });
      },
      // Then it isn't known, as before it was asked.
      () => {},
    );
    return () => {
      isLive = false;
    };
  }, [api, threadId, asked]);
  return answer !== null && answer.asked === asked ? answer.sees : null;
}
