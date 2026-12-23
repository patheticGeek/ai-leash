import { ConnectivitySettings } from "@ai-leash/ui/settings";
import { useEffect, useState } from "react";
import { useRemoteStatus } from "../../../data/remote";
import { api } from "../../../lib/tauriApi";

export default function ConnectivityPanel() {
  const status = useRemoteStatus();
  const [error, setError] = useState<string>();

  // A code works only while it's on the screen.
  useEffect(() => () => void api.cancelPairing(), []);

  if (!status) return null;

  // `remote://changed` brings the new status.
  const run = (change: Promise<unknown>) => {
    change.then(
      () => setError(undefined),
      (e) => setError(String(e)),
    );
  };

  return (
    <ConnectivitySettings
      status={status}
      error={error}
      onEnabledChange={(enabled) => run(api.setRemoteSettings({ enabled }))}
      onDeviceNameChange={(deviceName) =>
        run(api.setRemoteSettings({ deviceName }))
      }
      onStartPairing={() => run(api.startPairing())}
      onCancelPairing={() => run(api.cancelPairing())}
      onRevoke={(id) => run(api.revokePhone(id))}
    />
  );
}
