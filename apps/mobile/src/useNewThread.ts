import { useMentionSearch } from "@ai-leash/client/compose";
import type { HostApi, ProjectCheckouts } from "@ai-leash/core/host";
import { addPrefill, randomBranchName } from "@ai-leash/core/new-thread";
import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import {
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "@ai-leash/core/text";
import type {
  CheckoutPick,
  NewThreadSheet,
  NewThreadWriting,
} from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useRef, useState } from "react";
import { changeDraft, useDraft } from "./drafts";
import { isUncertain, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import {
  changeNewThread,
  finishNewThread,
  newThreadKey,
  pickProject,
  useNewThreadSettings,
} from "./newThreadSettings";
import { useAttaching } from "./useAttaching";

/** A v4 UUID. `crypto.randomUUID` isn't there on a page that came over the
 * network unencrypted, as the demo's in development. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

/** What the computer says to `ask`, asked anew with every `ask`; null until it
 * has said, and when it can't. `about`: an answer about something else doesn't
 * count, while an older one about the same does until the next is there. */
function useAnswer<T>(about: string, ask: (() => Promise<T>) | null): T | null {
  const [answer, setAnswer] = useState<{ about: string; is: T } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let isStale = false;
    ask().then(
      (is) => {
        if (!isStale) setAnswer({ about, is });
      },
      // Asked again with the next connection.
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [about, ask]);
  return answer?.about === about ? answer.is : null;
}

/** The project it's for: the one picked, the last one used here, or else on the
 * computer. */
function projectFor(
  { projects, phase }: ComputerLink,
  picked: string | null | undefined,
  lastId: string | null,
): string | null {
  // Before the computer has said, whatever was picked may be there.
  const isThere = (id: string) =>
    phase !== "connected" || projects.some((p) => p.id === id);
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
  const isGone =
    picked.kind === "worktree" &&
    checkouts !== null &&
    !checkouts.worktrees.some((w) => w.path === picked.path);
  return isGone ? { kind: "main" } : picked;
}

/** Writing a computer's next thread: its draft, what's picked for it, what the
 * computer has for it, and starting it. */
export function useNewThread({
  host,
  computer,
  isOn,
  sheet,
  onSheetChange,
  onStarted,
}: {
  host: ThreadHost;
  computer: ComputerLink;
  // The phone may start one.
  isOn: boolean;
  sheet: NewThreadSheet | null;
  onSheetChange: (sheet: NewThreadSheet | null) => void;
  // It's there. Not called once the screen is gone.
  onStarted: (threadId: string) => void;
}) {
  const { api, newThreadPicks } = host;
  const { id: computerId } = computer;
  const draftKey = newThreadKey(computerId);
  const draft = useDraft(draftKey);
  const { settings, lastProjectId } = useNewThreadSettings(computerId);
  const projectId = projectFor(computer, settings.projectId, lastProjectId);
  const [error, setError] = useState<string | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Asked again after each lost connection.
  const canAsk = isOn && computer.phase === "connected";
  const askProjects = useCallback(
    () => newThreadPicks.loadProjects(),
    [newThreadPicks],
  );
  const listed = useAnswer("", canAsk ? askProjects : null);
  const askCheckouts = useCallback(
    async () =>
      projectId === null ? null : api.newThread.listCheckouts(projectId),
    [api, projectId],
  );
  const about = projectId ?? "";
  const checkouts = useAnswer(about, canAsk ? askCheckouts : null);
  const checkout = checkoutIn(settings.checkout, checkouts);
  const worktreePath = checkout.kind === "worktree" ? checkout.path : null;
  const startsWith = useStartsWith(api, projectId, worktreePath, canAsk);
  const { picks } = settings;
  const askOptions = useCallback(
    () => newThreadPicks.load(projectId, picks),
    [newThreadPicks, projectId, picks],
  );
  const options: ComposeOptions | null = useAnswer(
    about,
    canAsk ? askOptions : null,
  );
  const { models, modelsError, loadModels } = useModels(
    newThreadPicks.loadModels,
    canAsk && sheet === "models",
  );

  const mentions = useMentionSearch(
    api,
    { projectRoot: projectId, worktreePath },
    mentionQuery,
  );
  const attaching = useAttaching({
    compose: api.compose,
    draftKey,
    options,
    onError: setError,
    closeSheet: () => onSheetChange(null),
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
    finishNewThread(computerId, threadId);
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
    sent?.what === what && computer.threads.some((t) => t.id === sent.threadId)
      ? sent.threadId
      : null;
  useEffect(() => {
    if (arrivedId && !sheet) finishRef.current(arrivedId);
  }, [arrivedId, sheet]);

  function setText(text: string) {
    if (!isStarting) changeDraft(draftKey, (d) => ({ ...d, text }));
  }

  function start(command: string | null) {
    // The same thread again, should it be there already.
    const threadId = sent?.what === what ? sent.threadId : newId();
    changeNewThread(computerId, { sent: { threadId, text: draft.text, what } });
    setIsStarting(true);
    api.newThread
      .start({
        threadId,
        projectRoot: projectId,
        worktreePath,
        ...(checkout.kind === "new"
          ? {
              newWorktree: {
                branch: checkout.branch.trim(),
                ...(checkout.base === null ? {} : { base: checkout.base }),
              },
            }
          : {}),
        picks,
        text: draft.text.trim(),
        attachments: command ? [] : draft.attachments.map((a) => a.id),
        ...(command ? { command } : {}),
      })
      .then(
        () => finishRef.current(threadId),
        (e) => {
          setIsStarting(false);
          if (isUncertain(e)) {
            setError(
              `${messageOf(e)} It may have started all the same. Sending it again won't start it twice.`,
            );
            return;
          }
          changeNewThread(computerId, { sent: undefined });
          setError(messageOf(e));
        },
      );
  }

  function onSend() {
    if (isStarting) return;
    setIsHelpOpen(false);
    setError(null);
    const { text } = draft;
    const own = localCommandIn(
      text,
      localCommandsFor(options?.canCompact ?? false),
    );
    if (own) {
      setText("");
      if (own === "help") setIsHelpOpen(true);
      else if (own === "model") onSheetChange("models");
      // There's nothing to clear or compact yet.
      return;
    }
    if (checkout.kind === "new" && !checkout.branch.trim()) {
      setError("Name the new worktree's branch first.");
      return;
    }
    start(shellCommandIn(text));
  }

  function onPick(pick: ComposePick) {
    // Another agent begins with its own defaults.
    const isOther =
      pick.agent !== undefined && pick.agent !== options?.agent.id;
    const { permission } = picks;
    const kept = isOther ? { ...(permission ? { permission } : {}) } : picks;
    changeNewThread(computerId, { picks: { ...kept, ...pick } });
  }

  const writing: NewThreadWriting | null = isOn
    ? {
        value: draft.text,
        onChange: setText,
        onSend,
        attachments: draft.attachments,
        ...attaching,
        onMentionQuery: setMentionQuery,
        mentions,
        error,
        onDismissError: () => setError(null),
        isHelpOpen,
        onCloseHelp: () => setIsHelpOpen(false),
        options,
        onPick,
        models,
        modelsError,
        onReloadModels: loadModels,
        isStarting,
      }
    : null;
  const paths = new Map(listed?.map((p) => [p.id, p.path]));
  return {
    writing,
    projects: computer.projects.map((p) => ({ ...p, path: paths.get(p.id) })),
    projectId,
    onProjectChange: (id: string | null) => pickProject(computerId, id),
    checkouts,
    checkout,
    onCheckoutChange: (next: CheckoutPick) =>
      changeNewThread(computerId, { checkout: next }),
    suggestBranch: () => randomBranchName(checkouts?.branches ?? []),
    startsWith,
    addToMessage: (text: string) => setText(addPrefill(draft.text, text)),
  };
}

/** What the computer would put in its context. */
function useStartsWith(
  api: HostApi,
  projectRoot: string | null,
  worktreePath: string | null,
  canAsk: boolean,
) {
  const ask = useCallback(
    () => api.newThread.getStartingContext({ projectRoot, worktreePath }),
    [api, projectRoot, worktreePath],
  );
  return useAnswer(projectRoot ?? "", canAsk ? ask : null);
}

/** Read each time they're looked at: the computer's agents may have others by
 * now. */
function useModels(load: () => Promise<AgentModels[]>, isOpen: boolean) {
  const [models, setModels] = useState<AgentModels[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const loadModels = useCallback(() => {
    setModelsError(null);
    load().then(setModels, (e) => {
      setModelsError(messageOf(e));
    });
  }, [load]);
  useEffect(() => {
    if (isOpen) loadModels();
  }, [isOpen, loadModels]);
  return { models, modelsError, loadModels };
}
