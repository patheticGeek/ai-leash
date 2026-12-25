import type { Drafts } from "@ai-leash/client/drafts";
import { createReviewDrafts, type ReviewDrafts } from "@ai-leash/client/review";
import {
  createThreadStreams,
  type ThreadStreams,
} from "@ai-leash/client/threads";
import type { HostApi, HostSubscription } from "@ai-leash/core/host";
import {
  type AgentModels,
  type ComposeOptions,
  type ComposePick,
  type NewThreadProject,
  type RemoteMethods,
  type RemoteTaskThread,
  type RemoteThread,
  readTask,
  readTaskAgent,
  type SendsToPhones,
  writeTaskAgent,
} from "@ai-leash/core/remote";
import { rememberMention } from "@ai-leash/core/text";
import type { Task, TaskAgentSettings, TaskSize } from "@ai-leash/core/types";
import {
  type AnchoredComment,
  formatReview,
  reviewMentions,
} from "@ai-leash/core/workspace";
import { createComputerDrafts, forgetDrafts } from "../drafts";
import { nullIfGone } from "../errors";
import { createHostClient } from "../link/hostClient";
import type { HostLink } from "../link/hostLink";
import { forgetStored } from "../stored";
import { createRemoteHost, projectParams } from "./remoteHost";
import { createClientTransport } from "./remoteTransport";

export type RelatedThreads = RemoteMethods["threads.related"]["result"];

/** Who answers a thread. The phone's own way: the desktop's pickers hold what's
 * picked in its window, the phone asks the computer for it. */
export interface MessagePicks {
  /** `isWriting`: a message was begun, so its agent is started. */
  load: (threadId: string, isWriting: boolean) => Promise<ComposeOptions>;
  /** Says when `load` may have something else to say. */
  subscribe: (threadId: string, onChange: () => void) => HostSubscription;
  loadModels: (threadId: string) => Promise<AgentModels[]>;
  pick: (threadId: string, pick: ComposePick) => Promise<ComposeOptions>;
}

/** The same for a thread that isn't there yet: what's picked stays on the phone
 * until it's started. */
export interface NewThreadPicks {
  loadProjects: () => Promise<NewThreadProject[]>;
  load: (
    projectId: string | null,
    picks: ComposePick,
  ) => Promise<ComposeOptions>;
  loadModels: () => Promise<AgentModels[]>;
}

/** More of a task than its board has, for its own screen. */
export interface TaskDetails {
  task: Task;
  /** What its thread runs with. Null: it has none (any more). */
  thread: RemoteTaskThread | null;
}

/** The phone's own way with tasks, as with a message's picks: the desktop knows
 * its agents and folders itself. */
export interface TaskReads {
  /** Null once it's gone. */
  load: (projectId: string, taskId: string) => Promise<TaskDetails | null>;
  /** Who would work on a task with this set for it. */
  loadOptions: (
    agent: TaskAgentSettings,
    size: TaskSize | null,
  ) => Promise<ComposeOptions>;
}

/** The comments left on a thread's checkout, and their way to its agent. */
export interface ThreadReviews {
  drafts: ReviewDrafts;
  /** All there are, as one message, or behind a turn that runs. With nothing to
   * send, or if someone else just sent one, it rejects and nothing is sent. */
  send: (
    threadId: string,
    rest: { note: string; attachments: readonly string[] },
  ) => Promise<void>;
}

/** One computer's threads, for the screens. */
export interface ThreadHost {
  api: HostApi;
  picks: MessagePicks;
  newThreadPicks: NewThreadPicks;
  tasks: TaskReads;
  reviews: ThreadReviews;
  /** What's written in its message boxes, here and elsewhere. */
  drafts: Drafts;
  /** The transcripts that are open. */
  streams: ThreadStreams;
  /** The threads that belong to one. */
  loadRelated: (threadId: string) => Promise<RelatedThreads>;
  /** One the list has, or that's done, or a project's own; null for any
   * other. */
  loadThread: (threadId: string) => Promise<RemoteThread | null>;
  /** A page of the done ones. */
  loadDone: (
    params: RemoteMethods["threads.done"]["params"],
  ) => Promise<RemoteMethods["threads.done"]["result"]>;
  /** What it tells its phones. Null: it's too old to say. */
  loadSends: () => Promise<SendsToPhones | null>;
}

/** Each computer's, by its id. Made once for the page: it follows what's open
 * for as long as that's looked at. */
export function createThreadHosts(link: HostLink) {
  const client = createHostClient(link);
  const hosts = new Map<string, ThreadHost>();

  function create(computerId: string): ThreadHost {
    const transport = createClientTransport(client, computerId);
    const find = () =>
      link.getState()?.computers.find((c) => c.id === computerId);
    const getLists = () => find() ?? { threads: [], projects: [] };
    const api = createRemoteHost(transport, getLists);
    const drafts = createReviewDrafts(api.review);
    return {
      api,
      drafts: createComputerDrafts(api.drafts, computerId),
      reviews: {
        drafts,
        send: async (threadId, { note, attachments }) => {
          // Where their lines are now, and whatever was left elsewhere.
          const comments = await api.review.listComments(threadId);
          if (comments.length === 0) {
            throw new Error("There are no comments to send any more.");
          }
          const anchored = comments.map(
            ({ anchor, ...comment }): AnchoredComment => ({
              comment,
              anchor: anchor ?? { ...comment, outdated: false },
              code: comment.snippet,
              relPath: comment.path,
            }),
          );
          await transport.request("review.send", {
            threadId,
            text: formatReview(anchored, note),
            commentIds: comments.map((c) => c.id),
            ...(attachments.length > 0
              ? { attachments: [...attachments] }
              : {}),
          });
          // The files it attaches show as chips on the sent message.
          for (const path of reviewMentions(anchored)) rememberMention(path);
          drafts.reload(threadId);
        },
      },
      picks: {
        load: (threadId, isWriting) =>
          transport.request("compose.options", {
            threadId,
            ...(isWriting ? { isWriting } : {}),
          }),
        subscribe: (threadId, onChange) =>
          transport.subscribe(
            `compose:${threadId}`,
            (event) => {
              if (event.type === "options_changed") onChange();
            },
            onChange,
          ),
        loadModels: async (threadId) =>
          (await transport.request("compose.models", { threadId })).agents,
        pick: (threadId, pick) =>
          transport.request("compose.pick", { threadId, ...pick }),
      },
      newThreadPicks: {
        loadProjects: async () =>
          (await transport.request("new_thread.projects", {})).projects,
        load: (projectId, picks) =>
          transport.request("new_thread.options", {
            ...projectParams(projectId),
            ...picks,
          }),
        loadModels: async () =>
          (await transport.request("new_thread.models", {})).agents,
      },
      tasks: {
        load: (projectId, taskId) =>
          transport.request("board.task", { taskId }).then(
            ({ task, description, agent, thread = null }) => ({
              task: {
                ...readTask(task, projectId),
                description,
                agent: readTaskAgent(agent),
              },
              thread,
            }),
            nullIfGone,
          ),
        loadOptions: (agent, size) =>
          transport.request("board.options", {
            agent: writeTaskAgent(agent),
            ...(size ? { size } : {}),
          }),
      },
      streams: createThreadStreams(api, {
        isRunning: (id) =>
          getLists().threads.some((t) => t.id === id && t.state === "running"),
        keepsLateHistory: true,
      }),
      loadRelated: (threadId) =>
        transport.request("threads.related", { threadId }),
      loadThread: (threadId) =>
        transport
          .request("threads.get", { threadId })
          .then(({ thread }) => thread, nullIfGone),
      loadDone: (params) => transport.request("threads.done", params),
      loadSends: async () =>
        (await transport.request("preferences.get", {})).sends ?? null,
    };
  }

  const of = (computerId: string): ThreadHost => {
    const host = hosts.get(computerId) ?? create(computerId);
    hosts.set(computerId, host);
    return host;
  };

  // With each connection a computer is given what was written without one.
  const connected = new Set<string>();
  const syncDrafts = () => {
    for (const { id, phase } of link.getState()?.computers ?? []) {
      if (phase !== "connected") connected.delete(id);
      else if (!connected.has(id)) {
        connected.add(id);
        of(id).drafts.sync();
      }
    }
  };
  const stopSyncing = link.subscribe(syncDrafts);
  syncDrafts();
  // Android may end the page once nobody sees it.
  const onHidden = () => {
    if (!document.hidden) return;
    for (const { drafts } of hosts.values()) drafts.flush();
  };
  document.addEventListener("visibilitychange", onHidden);

  return {
    of,
    /** All the phone keeps of a computer that's removed. */
    forget: (computerId: string) => {
      hosts.delete(computerId);
      forgetDrafts(computerId);
      forgetStored(computerId);
    },
    close: () => {
      stopSyncing();
      document.removeEventListener("visibilitychange", onHidden);
      client.close();
    },
  };
}

export type ThreadHosts = ReturnType<typeof createThreadHosts>;
