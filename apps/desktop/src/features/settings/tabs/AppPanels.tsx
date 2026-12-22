// Settings > Crash log and About: what the app reports about itself.
import { AboutSettings, CrashLogSettings } from "@ai-leash/ui/settings";
import { getIdentifier, getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import { api } from "../../../lib/tauriApi";

export function CrashLogPanel() {
  const [log, setLog] = useState<string | null>(null);

  const refresh = () => void api.getCrashLog().then(setLog);

  useEffect(() => {
    void api.getCrashLog().then(setLog);
  }, []);

  return (
    <CrashLogSettings
      log={log}
      onRefresh={refresh}
      onClear={() => void api.clearCrashLog().then(() => setLog(""))}
    />
  );
}

export function AboutPanel() {
  const [info, setInfo] = useState<{ version: string; appId: string }>();

  useEffect(() => {
    void Promise.all([getVersion(), getIdentifier()]).then(([version, appId]) =>
      setInfo({ version, appId }),
    );
  }, []);

  return (
    <AboutSettings
      {...info}
      commit={`${__COMMIT_HASH__}${import.meta.env.DEV ? " (dev)" : ""}`}
    />
  );
}
