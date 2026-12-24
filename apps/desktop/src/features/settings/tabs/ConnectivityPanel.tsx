import { ConnectivitySettings } from "@ai-leash/ui/settings";
import { useState } from "react";
import { useRemoteStatus } from "../../../data/remote";
import { api } from "../../../lib/tauriApi";

export default function ConnectivityPanel() {
  const status = useRemoteStatus();
  const [error, setError] = useState<string>();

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
      onDiscoverableChange={(discoverable) =>
        run(api.setRemoteSettings({ discoverable }))
      }
      onDeviceNameChange={(deviceName) =>
        run(api.setRemoteSettings({ deviceName }))
      }
      onSendChange={(send) => run(api.setRemoteSettings(send))}
      onAnswerRequest={(id, isAllowed) =>
        run(api.answerPairRequest(id, isAllowed))
      }
      onAccessChange={(id, access) => run(api.setPhoneAccess(id, access))}
      onRemove={(id) => run(api.revokePhone(id))}
    />
  );
}
