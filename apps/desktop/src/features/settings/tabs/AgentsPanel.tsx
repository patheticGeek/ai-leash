import { AgentsSettings } from "@ai-leash/ui/settings";
import { useEffect } from "react";
import {
  checkAgent,
  checkInstalled,
  deleteAgent,
  saveAgent,
  setDefaultAgent,
  useAgentConfigs,
  useDefaultAgent,
  useKeyStorageError,
} from "../../../data/agentSettings";
import { useAgentClis } from "../useAgentClis";
import ThreadDefaultsCards from "./ThreadDefaultsCards";

export default function AgentsPanel({
  onDirtyChange,
  split,
}: {
  onDirtyChange: (dirty: boolean) => void;
  split?: boolean;
}) {
  const { clis, addCli } = useAgentClis();
  const agents = useAgentConfigs();
  const defaultId = useDefaultAgent();
  const keyStorageError = useKeyStorageError();

  // A CLI or Node.js installed since the last check turns its agent on.
  useEffect(() => {
    void checkInstalled();
  }, []);

  return (
    <AgentsSettings
      agents={agents}
      defaultId={defaultId}
      onMakeDefault={(id) => void setDefaultAgent(id)}
      onSave={saveAgent}
      onDelete={(id) => void deleteAgent(id)}
      onCheck={checkAgent}
      keyStorageError={keyStorageError}
      clis={clis}
      onAddCli={addCli}
      threadDefaults={<ThreadDefaultsCards />}
      split={split}
      onDirtyChange={onDirtyChange}
    />
  );
}
