import { useConnectRequestToast } from "@ai-leash/ui/panels";
import { useEffect, useRef } from "react";
import { useConnectivity } from "../../data/connectivity";
import { useAppStore } from "../../store";

// Tells the user about a phone that asks to connect, with a toast that leads
// to Settings > Connectivity, where they allow or deny it. Not while that's
// open: the request is on screen there. The toast goes once the request does.
// (`notifications.rs` notifies when the window isn't focused.)
export function useConnectRequests() {
  const requests = useConnectivity()?.requests;
  const isListOpen = useAppStore(
    (s) => s.settingsModalOpen && s.settingsPanel === "connectivity",
  );
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useConnectRequestToast();
  // Each request's toast, by its id, to take it down.
  const toasts = useRef(new Map<string, () => void>());

  // biome-ignore lint/correctness/useExhaustiveDependencies: `showToast` is new on every render
  useEffect(() => {
    const untold = isListOpen ? [] : (requests ?? []);
    for (const [id, dismiss] of toasts.current) {
      if (untold.some((r) => r.id === id)) continue;
      dismiss();
      toasts.current.delete(id);
    }
    for (const request of untold) {
      if (toasts.current.has(request.id)) continue;
      const dismiss = showToast(request, () => openSettings("connectivity"));
      toasts.current.set(request.id, dismiss);
    }
  }, [requests, isListOpen, openSettings]);
}
