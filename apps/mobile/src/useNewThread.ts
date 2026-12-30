import { useDraft, useMentionSearch } from "@ai-leash/client/compose";
import { COMPOSER, useTopic } from "@ai-leash/client/topics";
import { HostCallError } from "@ai-leash/core/host";
import { addPrefill, randomBranchName } from "@ai-leash/core/new-thread";
import type { ListedProject } from "@ai-leash/core/remote";
import {
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "@ai-leash/core/text";
import type {
  CheckoutRef,
  ComposerOptions,
  StartThreadParams,
  ThreadPick,
} from "@ai-leash/core/types";
import type {
  CheckoutPick,
  NewThreadSheet,
  NewThreadWriting,
  OnSheetChange,
  ProjectCheckouts,
} from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDevicePreferences } from "./devicePreferences";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { newId } from "./newId";
import {
  changeNewThread,
  finishNewThread,
  type NewThreadSettings,
  newThreadDraft,
  pickCheckout,
  useNewThreadSettings,
} from "./newThreadSettings";
import { useAnswer } from "./useAnswer";
import { useAttaching } from "./useAttaching";
import { useCheckouts } from "./useCheckouts";
import type { ComputerLists } from "./useLists";
import { useMentionLookup, useTerminalMatches } from "./useMentionLookup";
import { useModels } from "./useModels";

/** The project it's for: the one picked, the last one used here, or else on the
 * computer. */
function projectFor(
  projects: readonly ListedProject[],
  // Before the computer has said, whatever was picked may be there.
  isConnected: boolean,
  picked: string | null | undefined,
  lastId: string | null,
): string | null {
  const isThere = (id: string) =>
    !isConnected || projects.some((p) => p.id === id);
  if (picked === null || (picked && isThere(picked))) return picked;
  if (lastId && isThere(lastId)) return lastId;
  const [latest] = [...projects].sort(
    (a, b) => b.lastOpenedAt - a.lastOpenedAt,
  );
  return latest?.id ?? null;
}

function checkoutIn(
  picked: CheckoutPick,
  checkouts: ProjectCheckouts | null,
): CheckoutPick {
  const isThere =
    picked.kind === "worktree" &&
    (checkouts === null ||
      checkouts.worktrees.some((w) => w.path === picked.path));
  return isThere ? picked : { kind: "main" };
}

/** Writing a computer's next thread: its draft, what's picked for it, what the
 * computer has for it, and starting it. */
export function useNewThread({
  link,
  computer,
  current,
  lists: { listed, all },
  isOn,
  sheet,
  onSheetChange,
  onStarted,
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  // The phone may start one.
  isOn: boolean;
  sheet: NewThreadSheet | null;
  onSheetChange: OnSheetChange<NewThreadSheet>;
  // It's there. Not called once the screen is gone.
  onStarted: (threadId: string) => void;
}) {
  const { host, drafts } = computer;
  const { id: computerId } = current;
  const { projects } = listed;
  const isConnected = current.phase === "connected";
  const { settings, lastProjectId } = useNewThreadSettings(computerId);
  const projectId = projectFor(
    projects,
    isConnected,
    settings.projectId,
    lastProjectId,
  );
  const of = useMemo(() => newThreadDraft(projectId), [projectId]);
  const draft = useDraft(drafts, of, { isFollowed: isOn });
  const { composerMaxRows } = useDevicePreferences();
  const [error, setError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Asked again after each lost connection.
  const canAsk = isOn && isConnected;
  // Asked again once a branch was switched from here.
  const [switches, setSwitches] = useState(0);
  const checkouts = useCheckouts(computer, projectId, canAsk, switches);
  const { newWorktree } = draft;
  const checkout: CheckoutPick =
    newWorktree && projectId !== null
      ? {
          kind: "new",
          branch: newWorktree.branch,
          base: newWorktree.base ?? null,
        }
      : checkoutIn(settings.checkout, checkouts);
  const place: CheckoutRef = {
    projectId: projectId ?? undefined,
    worktreePath: checkout.kind === "worktree" ? checkout.path : undefined,
  };
  const startsWith = useStartsWith(computer, place, canAsk);
  const { picks } = settings;
  const options = useOptions(computer, projectId, picks, isOn);
  const models = useModels(computer, isOn && sheet === "models");
  const mentions = useMentionSearch(host, place, mentionQuery);
  const terminals = useTerminalMatches(computer, {
    query: mentionQuery,
    threadId: null,
    checkout: place,
  });
  const resolveMention = useMentionLookup(computer, {
    text: isOn ? draft.text : "",
    threadId: null,
    checkout: place,
  });
  const attaching = useAttaching({
    link,
    computer,
    of,
    options,
    onError: setError,
    closeSheet: () => onSheetChange(null, true),
  });

  // Whatever leaves the screen in the meantime, a start that's done is.
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const finish = (threadId: string) => {
    finishNewThread(computerId, drafts, threadId);
    if (isShown.current) onStarted(threadId);
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });

  // The answer got lost, and there it is.
  const what = JSON.stringify([
    draft.text,
    draft.attachments.map((a) => a.id),
    projectId,
    checkout,
    picks,
  ]);
  const { sent } = settings;
  const arrivedId =
    sent?.what === what && all.threads.some((t) => t.id === sent.threadId)
      ? sent.threadId
      : null;
  useEffect(() => {
    if (arrivedId && !sheet) finishRef.current(arrivedId);
  }, [arrivedId, sheet]);

  // It's for this project from then on, whichever is used last meanwhile.
  const change = (changes: Partial<NewThreadSettings>) =>
    changeNewThread(computerId, { projectId, ...changes });

  function setText(text: string) {
    if (isStarting) return;
    if (settings.projectId !== projectId) change({});
    drafts.change(of, (d) => (d.text === text ? d : { ...d, text }));
  }

  async function start(command: string | null) {
    // The same thread again, should it be there already.
    const threadId = sent?.what === what ? sent.threadId : newId();
    change({ sent: { threadId, text: draft.text, what } });
    setIsStarting(true);
    const first: Partial<StartThreadParams> = command
      ? { command }
      : {
          clientId: newId(),
          text: draft.text.trim(),
          attachments: draft.attachments.map((a) => a.id),
        };
    if (checkout.kind === "new") {
      const { branch, base } = checkout;
      first.newWorktree = { branch: branch.trim(), base: base ?? undefined };
    }
    try {
      await host.request("threads.start", {
        threadId,
        ...place,
        pick: picks,
        ...first,
      });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      const isUncertain = e instanceof HostCallError && e.code === "no_answer";
      setIsStarting(false);
      if (!isUncertain) change({ sent: undefined });
      setError(
        isUncertain
          ? `${why} It may have started all the same. Sending it again won't start it twice.`
          : why,
      );
      return;
    }
    finishRef.current(threadId);
  }

  function onSend() {
    if (isStarting) return;
    setError(null);
    const { text } = draft;
    const own = localCommandIn(
      text,
      localCommandsFor(options?.canCompact ?? false),
    );
    if (own) {
      setText("");
      if (own === "help") onSheetChange("help");
      else if (own === "model") onSheetChange("models");
      // There's nothing to clear or compact yet.
      return;
    }
    if (checkout.kind === "new" && !checkout.branch.trim()) {
      setError("Name the new worktree's branch first.");
      return;
    }
    void start(shellCommandIn(text));
  }

  function onPick(pick: ThreadPick) {
    // Another agent begins with its own defaults.
    const isOther =
      pick.agent !== undefined && pick.agent !== options?.agent.id;
    const { permission } = picks;
    const kept = isOther ? { ...(permission ? { permission } : {}) } : picks;
    change({ picks: { ...kept, ...pick } });
  }

  const writing: NewThreadWriting | null = isOn
    ? {
        value: draft.text,
        resolveMention,
        maxRows: composerMaxRows,
        onChange: setText,
        onSend,
        attachments: draft.attachments,
        ...attaching,
        onMentionQuery: setMentionQuery,
        mentions: { ...mentions, terminals },
        error,
        onDismissError: () => setError(null),
        options,
        onPick,
        ...models,
        isStarting,
      }
    : null;
  return {
    writing,
    projects,
    projectId,
    // What's written goes along, as on the desktop. A checkout is one
    // project's.
    onProjectChange: (id: string | null) => {
      if (id === projectId) return;
      changeNewThread(computerId, {
        projectId: id,
        checkout: { kind: "main" },
      });
      void drafts.move(of, newThreadDraft(id));
    },
    checkouts,
    checkout,
    onCheckoutChange: (next: CheckoutPick) =>
      pickCheckout(computerId, drafts, projectId, next),
    /** Where the thread is to work. */
    switchBranch: (branch: string, base: string | null) =>
      host
        .request("git.switch", {
          checkout: place,
          branch,
          base: base ?? undefined,
        })
        .then(() => {})
        // Whatever came of it, what's there now is what the computer says.
        .finally(() => setSwitches((n) => n + 1)),
    suggestBranch: () => randomBranchName(checkouts?.branches ?? []),
    startsWith,
    addToMessage: (text: string) => setText(addPrefill(draft.text, text)),
  };
}

/** Who would answer it, given what's picked. What was told for an earlier pick
 * stays until the next is there. */
function useOptions(
  { topics }: ComputerHost,
  projectId: string | null,
  pick: ThreadPick,
  isOn: boolean,
): ComposerOptions | null {
  const params = isOn ? { projectId: projectId ?? undefined, pick } : null;
  const { value } = useTopic(topics, COMPOSER, params);
  const told = value?.options;
  const [last, setLast] = useState<{
    projectId: string | null;
    options: ComposerOptions;
  } | null>(null);
  if (told && (last?.options !== told || last.projectId !== projectId)) {
    setLast({ projectId, options: told });
  }
  return told ?? (last?.projectId === projectId ? last.options : null);
}

/** What the computer would put in its context. */
function useStartsWith(
  { host }: ComputerHost,
  { projectId, worktreePath }: CheckoutRef,
  canAsk: boolean,
) {
  const ask = useCallback(
    () =>
      host.request("composer.starting_context", { projectId, worktreePath }),
    [host, projectId, worktreePath],
  );
  return useAnswer(projectId ?? "", canAsk ? ask : null);
}
