import { useAnnounce } from "@astryxdesign/core/hooks";
import { useEffect } from "react";

/** Tells a screen reader what a drop over the box would do (`message`, null
 * while there's none), once for as long as it says the same. */
export function useDropAnnouncement(message: string | null) {
  const announce = useAnnounce({ hasReplace: true });
  useEffect(() => {
    if (message) announce(message);
  }, [message, announce]);
}
