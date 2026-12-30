import type {
  ElicitationRequestPayload,
  Prompt,
  PromptList,
  PromptsEvent,
} from "@ai-leash/core/types";
import { host } from "../lib/host";
import { useAppStore } from "./index";

function add(prompt: Prompt): void {
  const store = useAppStore.getState();
  if (prompt.kind === "permission") store.addPendingPermission(prompt.request);
  // Its form is the agent's own, which the prompt checks as it shows it.
  if (prompt.kind === "question") {
    store.addPendingElicitation(prompt.request as ElicitationRequestPayload);
  }
}

function resolve(id: string): void {
  const store = useAppStore.getState();
  store.resolvePendingPermission(id);
  store.resolvePendingElicitation(id);
}

function onEvent(event: PromptsEvent): void {
  if (event.type === "asked") add(event.prompt);
  if (event.type === "resolved") resolve(event.promptId);
}

// One that's there already stays: a plan opens its tab only once.
function onState({ prompts }: PromptList): void {
  const { pendingPermissions, pendingElicitations } = useAppStore.getState();
  const known = { ...pendingPermissions, ...pendingElicitations };
  const open = prompts.filter((prompt) => prompt.kind !== "unknown");
  for (const id of Object.keys(known)) {
    if (!open.some(({ request }) => request.id === id)) resolve(id);
  }
  for (const prompt of open) {
    if (!(prompt.request.id in known)) add(prompt);
  }
}

/** Keeps what waits for the user, in any thread, to what the host has. Returns
 * how to stop. */
export function followPrompts(): () => void {
  return host.subscribe(
    "prompts",
    {},
    {
      onState,
      onEvents: (events) => {
        for (const event of events) onEvent(event);
      },
      onError: console.error,
    },
  );
}
