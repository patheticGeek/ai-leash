import type {
  PermissionLevel,
  PickParams,
  ThreadPick,
} from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import { getThread, threadMade } from "../data/threads";
import { host } from "../lib/host";
import { LS_KEYS } from "../lib/localStorageKeys";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import { legacyPermissionMode, permissionOf } from "./permissionSlice";

// Which backend a thread talks to, and its own model/effort choice
// there. `backendId` is a registry id (`data/backends.ts`); `model` is an
// Ollama model name, a free-text OpenAI-compatible model id, or an ACP
// agent's own model value ("" = the backend's default); `effort` and
// `agentMode` (the agent's own permission mode, e.g. "acceptEdits") are only
// used by an ACP agent that offers them.
export interface ThreadBackendSelection {
  backendId: string;
  model: string;
  effort: string | null;
  agentMode: string | null;
}

type PickChange = Omit<PickParams, "threadId">;

/** A selection as the host takes one: all of it, with null for what isn't
 * picked. */
const changeOf = (selection: ThreadBackendSelection) => ({
  agent: selection.backendId,
  model: selection.model || null,
  effort: selection.effort,
  mode: selection.agentMode,
});

/** What a new thread starts with. */
export function pickOf(
  selection: ThreadBackendSelection | null,
  level: PermissionLevel | null,
): ThreadPick {
  return withChange(undefined, {
    ...(selection?.backendId ? changeOf(selection) : {}),
    ...(level ? { permission: permissionOf(level) } : {}),
  });
}

export function selectionOf(
  pick: ThreadPick | undefined,
): ThreadBackendSelection | null {
  if (!pick?.agent) return null;
  return {
    backendId: pick.agent,
    model: pick.model ?? "",
    effort: pick.effort ?? null,
    agentMode: pick.mode ?? null,
  };
}

/** What's picked for a thread: what its row says, with what's changed here
 * since. */
export function withChange(
  saved: ThreadPick | undefined,
  change: PickChange | undefined,
): ThreadPick {
  const { agent, model, effort, mode, permission } = change ?? {};
  const next = <T>(value: T | null | undefined, before: T | undefined) =>
    value === undefined ? before : (value ?? undefined);
  return {
    agent: next(agent, saved?.agent),
    model: next(model, saved?.model),
    effort: next(effort, saved?.effort),
    mode: next(mode, saved?.mode),
    permission: next(permission, saved?.permission),
  };
}

/** What's picked for a thread right now, for code outside React. */
export const currentPick = (
  s: Pick<AppStore, "pickChanges">,
  threadId: string,
): ThreadPick => withChange(getThread(threadId)?.pick, s.pickChanges[threadId]);

// By thread, while a change is on its way to the host: one at a time, as the
// one that comes last holds. `next` is what was picked since.
interface Saving {
  next: PickChange | null;
  saved: Promise<void>;
}
const saving = new Map<string, Saving>();

/** Resolves once the host has the thread and what was picked for it so far.
 * Rejects if the thread can't be made. */
export async function threadReady(threadId: string): Promise<void> {
  await threadMade(threadId);
  await saving.get(threadId)?.saved;
}

/** What the thread used last in a project has picked, or null. */
export async function lastSelection(
  projectId: string | undefined,
): Promise<ThreadBackendSelection | null> {
  // Also what was picked just now.
  await Promise.all([...saving.values()].map((s) => s.saved));
  const { pick } = await host.request("threads.last_pick", { projectId });
  return selectionOf(pick);
}

export interface SelectionSlice {
  // What was picked here for a thread and isn't saved yet. Its row
  // (`Thread.pick`) has the rest, whoever picked it, so nothing keeps a copy
  // that could go stale. A still-unsent new thread has no id and keeps its
  // choice in its draft instead.
  pickChanges: Record<string, PickChange>;
  // Picks something for a thread, from its next message on.
  changePick: (threadId: string, change: PickChange) => void;
  setThreadBackend: (
    threadId: string,
    selection: ThreadBackendSelection,
  ) => void;
  // Before the host kept the picks, each window did: hands those over, once.
  // They can be for a thread that isn't loaded here.
  importOldPicks: () => Promise<void>;
}

export const selectionSlice: StateCreator<AppStore, [], [], SelectionSlice> = (
  set,
  get,
) => ({
  pickChanges: {},

  changePick: (threadId, change) => {
    set((s) => ({
      pickChanges: {
        ...s.pickChanges,
        [threadId]: { ...s.pickChanges[threadId], ...change },
      },
    }));
    const mine = saving.get(threadId);
    if (mine) {
      mine.next = { ...mine.next, ...change };
      return;
    }
    const started: Saving = { next: change, saved: Promise.resolve() };
    const save = async () => {
      while (started.next) {
        const { next } = started;
        started.next = null;
        try {
          await threadMade(threadId);
          await host.request("threads.pick", { threadId, ...next });
        } catch (e) {
          console.error(e);
        }
        // The row has it: the host tells of a change before it answers. Or it
        // couldn't be saved, and the row is what holds.
        set((s) => {
          const { [threadId]: _, ...pickChanges } = s.pickChanges;
          if (started.next) pickChanges[threadId] = started.next;
          return { pickChanges };
        });
      }
      saving.delete(threadId);
    };
    saving.set(threadId, started);
    started.saved = save();
  },

  setThreadBackend: (threadId, selection) => {
    if (!selection.backendId) return;
    const change = changeOf(selection);
    const now = currentPick(get(), threadId);
    // The rest of another agent's go with it. Otherwise only what's new is
    // told, so what another client picks meanwhile stays.
    const news = Object.entries(change).filter(
      ([key, value]) =>
        now.agent !== change.agent ||
        (now[key as keyof typeof change] ?? null) !== value,
    );
    if (news.length > 0) {
      get().changePick(threadId, Object.fromEntries(news) as PickChange);
    }
  },

  importOldPicks: async () => {
    const read = (key: string) =>
      localStorageJson.read<Record<string, unknown> | null>(key, null) ?? {};
    const backends = read(LS_KEYS.backendByThread);
    const levels = read(LS_KEYS.permissionMode);
    const ids = new Set([...Object.keys(backends), ...Object.keys(levels)]);
    const picks = [...ids].flatMap((threadId): PickParams[] => {
      const selection = fromLegacyEntry(backends[threadId]);
      const level = legacyPermissionMode(levels[threadId]);
      if (!selection && !level) return [];
      return [
        {
          threadId,
          ...(selection ? changeOf(selection) : {}),
          ...(level ? { permission: permissionOf(level) } : {}),
        },
      ];
    });
    try {
      if (picks.length > 0)
        await host.request("threads.import_picks", { picks });
    } catch (e) {
      // The next start tries again.
      console.error(e);
      return;
    }
    localStorage.removeItem(LS_KEYS.backendByThread);
    localStorage.removeItem(LS_KEYS.permissionMode);
  },
});

// The pre-DB `LS_KEYS.backendByThread` blob held one of these per thread.
function fromLegacyEntry(value: unknown): ThreadBackendSelection | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  if (v.kind === "acp" && str(v.acpActiveId)) {
    return {
      backendId: str(v.acpActiveId),
      model: str(v.acpModel),
      effort: str(v.acpEffort) || null,
      agentMode: null,
    };
  }
  if (v.kind === "builtin" && str(v.providerActiveId)) {
    return {
      backendId: str(v.providerActiveId),
      model: str(v.model),
      effort: null,
      agentMode: null,
    };
  }
  return null;
}
