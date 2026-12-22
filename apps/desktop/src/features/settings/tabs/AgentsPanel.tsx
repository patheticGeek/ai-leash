import { AgentsSettings } from "@ai-leash/ui/settings";
import { useEffect } from "react";
import {
  BUILTIN_AGENTS,
  deleteBackend,
  refreshBuiltinAgents,
  saveBackend,
  useBackends,
  useDefaultBackendId,
  useKeyStorageError,
} from "../../../data/backends";
import { useAgentClis } from "../useAgentClis";
import ThreadDefaultsCards from "./ThreadDefaultsCards";
import { useMakeDefaultBackend } from "./useMakeDefaultBackend";

export default function AgentsPanel({
  onDirtyChange,
  split,
}: {
  onDirtyChange: (dirty: boolean) => void;
  split?: boolean;
}) {
  const { clis, addCli } = useAgentClis();
  const backends = useBackends();
  const defaultId = useDefaultBackendId();
  const makeDefault = useMakeDefaultBackend();
  const keyStorageError = useKeyStorageError();

  // A CLI or Node.js installed since the last check turns its agent on.
  useEffect(() => {
    void refreshBuiltinAgents();
  }, []);

  return (
    <AgentsSettings
      backends={backends}
      defaultId={defaultId}
      onMakeDefault={makeDefault}
      onSave={saveBackend}
      onDelete={(id) => void deleteBackend(id)}
      builtins={BUILTIN_AGENTS}
      keyStorageError={keyStorageError}
      clis={clis}
      onAddCli={addCli}
      threadDefaults={<ThreadDefaultsCards />}
      split={split}
      onDirtyChange={onDirtyChange}
    />
  );
}
