import { isUsable } from "@ai-leash/core/workspace";
import { NewThreadsCards } from "@ai-leash/ui/settings";
import {
  setDefaultAgent,
  useAgentConfigs,
  useDefaultAgent,
} from "../../../data/agentSettings";
import ThreadDefaultsCard from "./ThreadDefaultsCard";

/** The default agent and the per-thread-type defaults: under Settings > Agents'
 * list, and the first-run setup's Thread step. */
export default function ThreadDefaultsCards() {
  return (
    <NewThreadsCards
      agents={useAgentConfigs().filter(isUsable)}
      defaultId={useDefaultAgent()}
      onMakeDefault={(id) => void setDefaultAgent(id)}
      renderRole={(role) => <ThreadDefaultsCard key={role.kind} {...role} />}
    />
  );
}
