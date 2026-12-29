import { AGENTS, PREFERENCES, useTopic } from "@ai-leash/client/topics";
import { createInOrder } from "@ai-leash/core/host";
import { supports } from "@ai-leash/core/remote";
import type { UpdatePreferencesParams } from "@ai-leash/core/types";
import {
  ComputerAgentScreen,
  ComputerAgentsScreen,
  ComputerEditorScreen,
  ComputerFilesScreen,
  type ComputerPage,
  type ComputerPageProps,
  ComputerThreadsScreen,
} from "@ai-leash/ui/mobile";
import { useEffect, useState } from "react";
import { knownAccess, whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import {
  goBack,
  openScreen,
  type SettingsScreenRef,
  useSheet,
} from "./useScreen";

/** A page of one computer's own settings. */
export function ComputerSettings({
  link,
  computer: { host, topics },
  shown,
  screen,
}: {
  link: HostLink;
  computer: ComputerHost;
  /** Whose settings these are. */
  shown: ComputerLink;
  screen: SettingsScreenRef & { page: ComputerPage };
}) {
  const { page, agentId } = screen;
  const isAgents = page === "agents";
  const agents = useTopic(
    topics,
    AGENTS,
    isAgents && supports(shown, "agents") ? {} : null,
  );
  const told = useTopic(
    topics,
    PREFERENCES,
    supports(shown, "preferences") ? {} : null,
  );
  const preferences = told.value ?? null;
  const [error, setError] = useState<string | null>(null);
  // Every key typed saves the command: the last one has to be what stays.
  const [inOrder] = useState(createInOrder);
  const onSheetChange = useSheet(screen.sheet, (sheet) =>
    openScreen({ ...screen, sheet }),
  );

  // It may have installed one since, or have others to answer with.
  const isAsking = isAgents && shown.phase === "connected";
  useEffect(() => {
    if (!isAsking) return;
    host.request("agents.check_installed", {}).catch(() => {});
    host.request("agents.refresh_models", {}).catch(() => {});
  }, [host, isAsking]);

  const update = (params: UpdatePreferencesParams) =>
    inOrder(() => host.request("preferences.update", params)).then(
      () => setError(null),
      (e) => {
        setError(explain(e));
        throw e;
      },
    );
  // What isn't told otherwise is told over the page.
  const save = (params: UpdatePreferencesParams) =>
    void update(params).catch(() => {});
  const makeDefault = (agent: string) =>
    host.request("agents.set_default", { agent }).then(
      () => setError(null),
      (e) => setError(explain(e)),
    );

  const frame: ComputerPageProps = {
    connection: connectionOf(shown),
    onRetry: link.retryNow,
    onConnect: () => connectAgain(link, shown),
    cannotWrite:
      (knownAccess(shown) &&
        whyNot(shown, "preferences.update", "change it")) ??
      undefined,
    error,
    onDismissError: () => setError(null),
    onBack: goBack,
  };
  const value = <T,>(read: (p: NonNullable<typeof preferences>) => T) =>
    preferences ? read(preferences) : null;

  if (page === "thread") {
    return (
      <ComputerThreadsScreen
        {...frame}
        autoResumeOnLimit={value((p) => p.autoResumeOnLimit ?? false)}
        onChange={(autoResumeOnLimit) => save({ autoResumeOnLimit })}
        pickedWorktrees={preferences?.pickedWorktrees}
        onPickedWorktreesChange={(pickedWorktrees) => save({ pickedWorktrees })}
      />
    );
  }
  if (page === "editor") {
    return (
      <ComputerEditorScreen
        {...frame}
        ideCommand={value((p) => p.ideCommand ?? "")}
        onChange={(ideCommand) => save({ ideCommand })}
      />
    );
  }
  if (page === "files") {
    return (
      <ComputerFilesScreen
        {...frame}
        // It says why it wasn't taken under the field.
        error={null}
        watcherExclude={value((p) => p.watcherExclude ?? [])}
        onSave={(watcherExclude) =>
          inOrder(async () => {
            await host.request("preferences.update", { watcherExclude });
          }).catch((e) => {
            throw new Error(explain(e));
          })
        }
      />
    );
  }
  const list = agents.value ? (agents.value.setUp ?? []) : null;
  const defaultAgent = agents.value?.defaultAgent;
  if (agentId) {
    const agent = list?.find((a) => a.id === agentId) ?? null;
    return (
      <ComputerAgentScreen
        key={agentId}
        {...frame}
        agent={agent}
        isGone={list !== null && !agent}
        isDefault={agentId === defaultAgent}
        onMakeDefault={(id) => void makeDefault(id)}
        onCheck={(agent) =>
          host.request("agents.check", { agent }).catch((e) => {
            throw new Error(explain(e));
          })
        }
      />
    );
  }
  return (
    <ComputerAgentsScreen
      {...frame}
      agents={list}
      agentsError={agents.error?.message ?? null}
      onRetryAgents={agents.retry}
      offered={agents.value?.agents ?? []}
      defaultAgent={defaultAgent}
      threadDefaults={preferences}
      onOpenAgent={(id) => openScreen({ ...screen, sheet: null, agentId: id })}
      onMakeDefault={(id) => void makeDefault(id)}
      onThreadDefaultChange={(kind, patch) => save({ [kind]: patch })}
      sheet={screen.sheet}
      onSheetChange={onSheetChange}
    />
  );
}
