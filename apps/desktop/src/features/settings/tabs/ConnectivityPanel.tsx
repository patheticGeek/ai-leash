import { ConnectivitySettings } from "@ai-leash/ui/settings";
import { useEffect, useState } from "react";
import {
  followConnectivity,
  useConnectivity,
} from "../../../data/connectivity";
import { host } from "../../../lib/host";

export default function ConnectivityPanel() {
  const connectivity = useConnectivity();
  // It's followed for as long as the app runs. This has it look again at which
  // addresses this computer has.
  useEffect(followConnectivity, []);
  const [error, setError] = useState<string>();

  if (!connectivity) return null;

  // The host tells what became of it.
  const run = (change: Promise<unknown>) => {
    change.then(
      () => setError(undefined),
      (e) => setError(String(e)),
    );
  };

  return (
    <ConnectivitySettings
      connectivity={connectivity}
      error={error}
      onChange={(patch) => run(host.request("connectivity.update", patch))}
      onAnswerRequest={(requestId, isAllowed) =>
        run(
          host.request("connectivity.answer_request", { requestId, isAllowed }),
        )
      }
      onAccessChange={(phoneId, access) =>
        run(host.request("connectivity.set_phone_access", { phoneId, access }))
      }
      onRemove={(phoneId) =>
        run(host.request("connectivity.revoke_phone", { phoneId }))
      }
    />
  );
}
