import { isUsable } from "@ai-leash/core/workspace";
import { NewThreadsCards } from "@ai-leash/ui/settings";
import { useBackends, useDefaultBackendId } from "../../../data/backends";
import ThreadDefaultsCard from "./ThreadDefaultsCard";
import { useMakeDefaultBackend } from "./useMakeDefaultBackend";

/** The default agent and the per-thread-type defaults: under Settings > Agents'
 * list, and the first-run setup's Thread step. */
export default function ThreadDefaultsCards() {
  return (
    <NewThreadsCards
      agents={useBackends().filter(isUsable)}
      defaultId={useDefaultBackendId()}
      onMakeDefault={useMakeDefaultBackend()}
      renderRole={(role) => <ThreadDefaultsCard key={role.kind} {...role} />}
    />
  );
}
