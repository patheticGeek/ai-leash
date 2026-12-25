import type {
  AttachOptions,
  FileSource,
  HostApi,
  HostCheckout,
  HostDiffFile,
  MentionThread,
  NewThreadPlace,
  OutgoingMessage,
  ReadOptions,
} from "@ai-leash/core/host";
import {
  draftPlace,
  draftsTopic,
  joinHunks,
  type MentionedThread,
  type RemoteChangedFile,
  type RemoteCheckout,
  type RemoteComment,
  type RemoteMethods,
  type RemoteProject,
  type RemoteThread,
  readAttachments,
  readBranch,
  readComment,
  readDiffFile,
  readDraft,
  readEpic,
  readFolderEntry,
  readGitStatus,
  readPreferences,
  readQueue,
  readQuota,
  readRateLimit,
  readTask,
  readThreadEvent,
  readTranscript,
  readUsage,
  readWorktree,
  writePreferences,
  writeTaskAgent,
} from "@ai-leash/core/remote";
import { THREAD_EVENT_TYPES } from "@ai-leash/core/transcript";
import type {
  DirEntryInfo,
  GitBranch,
  GitDiffHunk,
  ProjectSummary,
  ThreadSummary,
} from "@ai-leash/core/types";
import { nullIfGone } from "../errors";
import type { RemoteTransport } from "./remoteTransport";

/** What a piece of a file holds: in base64, with what's around it, well under
 * `MAX_MESSAGE_BYTES`. */
const PIECE_BYTES = 512 * 1024;

/** How often a file is read from its start again because it changed between two
 * of its pages: an agent may be at it. */
const FILE_TRIES = 3;
const KEEPS_CHANGING = "This file keeps changing. Try again in a moment.";

/** What a computer says of its threads by itself, whether asked or not. */
export interface RemoteLists {
  threads: readonly RemoteThread[];
  projects: readonly RemoteProject[];
}

/** One computer's `HostApi`, over its connection. */
export function createRemoteHost(
  transport: RemoteTransport,
  getLists: () => RemoteLists,
): HostApi {
  // The computer knows whether a turn runs, and who answers.
  const send = async ({ threadId, text, attachments }: OutgoingMessage) => {
    await transport.request("compose.send", {
      threadId,
      text,
      ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
    });
  };
  let lastUpload: Promise<unknown> = Promise.resolve();
  return {
    threads: {
      list: async () => getLists().threads.map(threadSummary),
      listProjects: async () => getLists().projects.map(projectSummary),
      get: (threadId) =>
        transport
          .request("threads.get", { threadId })
          .then(({ thread }) => threadSummary(thread), nullIfGone),
      loadHistory: async (threadId, before) => {
        const page = await transport.request("threads.history", {
          threadId,
          before,
        });
        return { messages: readTranscript(page.items), before: page.before };
      },
      getContextUsage: async (threadId) => {
        const { usage } = await transport.request("threads.status", {
          threadId,
        });
        return readUsage(usage);
      },
      getRateLimitResume: async (threadId) => {
        const { rateLimit } = await transport.request("threads.status", {
          threadId,
        });
        return readRateLimit(rateLimit);
      },
      subscribe: (
        threadId,
        { types = THREAD_EVENT_TYPES, onEvent, onMissed, onReplaced },
      ) =>
        transport.subscribe(
          `thread:${threadId}`,
          (event) => {
            if (event.type === "history_changed") return onReplaced?.();
            const read = readThreadEvent(event);
            if (read && types.includes(read.type)) onEvent(read);
          },
          () => onMissed?.(),
        ),
    },
    compose: {
      send,
      queue: send,
      stop: async (threadId) => {
        await transport.request("compose.stop", { threadId });
      },
      retry: async (threadId) => {
        await transport.request("compose.retry", { threadId });
      },
      newSession: async (threadId) => {
        await transport.request("compose.new_session", { threadId });
      },
      seesImages: async (threadId) => {
        const { seesImages } = await transport.request("compose.sees_images", {
          threadId,
        });
        return seesImages ?? null;
      },
      runCommand: async (threadId, command) => {
        await transport.request("compose.run_command", { threadId, command });
      },
      clear: async (threadId) => {
        await transport.request("compose.clear", { threadId });
      },
      compact: async (threadId) => {
        await transport.request("compose.compact", { threadId });
        return null;
      },

      listQueue: async (threadId) => {
        const { messages } = await transport.request("compose.queue", {
          threadId,
        });
        return readQueue(messages);
      },
      editQueued: async ({ threadId, id: messageId }, text) => {
        await transport.request("compose.queue_edit", {
          threadId,
          messageId,
          text,
        });
      },
      removeQueued: async ({ threadId, id: messageId }) => {
        await transport.request("compose.queue_remove", {
          threadId,
          messageId,
        });
      },
      moveQueued: async ({ threadId, id: messageId }, index) => {
        await transport.request("compose.queue_move", {
          threadId,
          messageId,
          index,
        });
      },
      sendQueuedNow: async ({ threadId, id: messageId }) => {
        await transport.request("compose.queue_send_now", {
          threadId,
          messageId,
        });
      },
      subscribeQueue: (threadId, onQueue, onMissed) =>
        transport.subscribe(
          `compose:${threadId}`,
          (event) => {
            if (event.type === "queue") onQueue(readQueue(event.messages));
          },
          () => onMissed?.(),
        ),

      searchFiles: async (query, { threadId }) => {
        if (!threadId) return [];
        const { files } = await transport.request("compose.files", {
          threadId,
          query,
        });
        return files.map(mentionedFile);
      },
      listMentionThreads: async (threadId) => {
        const { threads } = await transport.request("compose.threads", {
          threadId,
        });
        return threads.map(mentionThread);
      },

      // One file after the other too.
      attach: (file, options) => {
        const attached = lastUpload.then(() =>
          upload(transport, file, options),
        );
        lastUpload = attached.catch(() => {});
        return attached;
      },
      discardAttachment: async (id) => {
        await transport.request("compose.upload_discard", { id });
      },
    },
    newThread: {
      listCheckouts: async (projectId) => {
        const { main, worktrees, branches } = await transport.request(
          "new_thread.checkouts",
          { projectId },
        );
        if (!main) return null;
        return {
          branch: main.branch ?? null,
          changedFiles: main.changedFiles ?? 0,
          worktrees: worktrees.map(({ path, branch = null }) => ({
            path,
            branch,
          })),
          branches,
        };
      },
      getStartingContext: (place) =>
        transport.request("new_thread.starts_with", placeParams(place)),
      searchFiles: async (query, place) => {
        const { files } = await transport.request("new_thread.files", {
          ...placeParams(place),
          query,
        });
        return files.map(mentionedFile);
      },
      listMentionThreads: async (projectRoot) => {
        const { threads } = await transport.request(
          "new_thread.threads",
          projectParams(projectRoot),
        );
        return threads.map(mentionThread);
      },
      start: async ({ threadId, newWorktree, picks, command, ...thread }) => {
        const { text, attachments } = thread;
        await transport.request("new_thread.start", {
          threadId,
          ...placeParams(thread),
          ...(newWorktree ? { newWorktree } : {}),
          ...picks,
          ...(command ? { command } : { text }),
          ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
        });
      },
    },
    threadActions: {
      rename: async (threadId, title) => {
        await transport.request("thread_actions.rename", { threadId, title });
      },
      setDone: async (threadId, isDone, confirmedTaskId) => {
        const { needsConfirmation: asked } = await transport.request(
          "thread_actions.set_done",
          {
            threadId,
            isDone,
            ...(confirmedTaskId ? { confirmedTaskId } : {}),
          },
        );
        if (!asked) return null;
        const { taskId, taskNumber, uncommitted, unmergedCommits } = asked;
        return {
          task: { id: taskId, number: taskNumber },
          changes: { uncommitted, unmergedCommits },
        };
      },
      delete: async (threadId) => {
        await transport.request("thread_actions.delete", { threadId });
      },
      openSideThread: async (threadId, sideThreadId) => {
        await transport.request("thread_actions.open_side_thread", {
          threadId,
          sideThreadId,
        });
      },
      deleteSubAgent: async (threadId) => {
        await transport.request("thread_actions.delete_sub_agent", {
          threadId,
        });
      },
      stopTerminal: async (terminalId) => {
        await transport.request("thread_actions.stop_terminal", { terminalId });
      },
    },
    usage: {
      listQuotas: async () => {
        const { agents } = await transport.request("usage.quota", {});
        return agents.map(readQuota);
      },
      resumeAtReset: async (threadId) => {
        await transport.request("usage.resume_at_reset", { threadId });
      },
      resumeNow: async (threadId) => {
        await transport.request("usage.resume_now", { threadId });
      },
      dismissLimit: async (threadId) => {
        await transport.request("usage.dismiss_limit", { threadId });
      },
      forgetLimit: async (threadId) => {
        await transport.request("usage.forget_limit", { threadId });
      },
    },
    board: {
      get: async (projectId, { includeOlderDone = false } = {}) => {
        const { tasks, epics, doneCount, isSharedCheckout } =
          await transport.request("board.get", {
            projectId,
            ...(includeOlderDone ? { includeOlderDone } : {}),
          });
        return {
          tasks: tasks.map((task, i) => ({
            ...readTask(task, projectId, i),
            description: "",
            agent: {},
          })),
          epics: epics.map((epic, i) => readEpic(epic, projectId, i)),
          doneCount,
          isSharedCheckout: isSharedCheckout === true,
          parallelMainCheckoutTasks: false,
        };
      },
      listSummaries: async () => {
        const { boards } = await transport.request("board.summaries", {});
        return boards.map(({ projectId, ...counts }) => ({
          ...counts,
          projectRoot: projectId,
        }));
      },
      openProjectThread: async (projectId) => {
        const { threadId } = await transport.request("board.open_thread", {
          projectId,
        });
        return threadId;
      },
      createTask: async (
        projectId,
        { size, epicId, agent = {}, ...fields },
      ) => {
        const { task } = await transport.request("board.create_task", {
          projectId,
          ...fields,
          ...(size ? { size } : {}),
          ...(epicId ? { epicId } : {}),
          agent: writeTaskAgent(agent),
        });
        const { description = "" } = fields;
        return { ...readTask(task, projectId), description, agent };
      },
      updateTask: async (taskId, { status, agent, ...fields }) => {
        if (agent || Object.keys(fields).length > 0) {
          await transport.request("board.update_task", {
            taskId,
            ...fields,
            ...(agent ? { agent: writeTaskAgent(agent) } : {}),
          });
        }
        if (status) {
          await transport.request("board.move_task", { taskId, status });
        }
      },
      moveTask: async (taskId, status, beforeId) => {
        await transport.request("board.move_task", {
          taskId,
          status,
          ...(beforeId ? { beforeTaskId: beforeId } : {}),
        });
      },
      deleteTask: async (taskId) => {
        await transport.request("board.delete_task", { taskId });
      },
      startTask: async (taskId, agent) => {
        const { threadId } = await transport.request("board.start_task", {
          taskId,
          ...(agent
            ? {
                agent: writeTaskAgent({
                  ...agent,
                  modelBackendId: agent.backendId,
                }),
              }
            : {}),
        });
        return threadId;
      },
      // Its place in Done is the computer's to say.
      finishTask: async (taskId, { isConfirmed = false } = {}) => {
        const { needsConfirmation: asked } = await transport.request(
          "board.finish_task",
          { taskId, ...(isConfirmed ? { isConfirmed } : {}) },
        );
        if (!asked) return null;
        const { uncommitted, unmergedCommits } = asked;
        return { uncommitted, unmergedCommits };
      },
      createEpic: async (projectId, { title, description, color }) => {
        const { epic } = await transport.request("board.create_epic", {
          projectId,
          title,
          ...(description ? { description } : {}),
          ...(color ? { color } : {}),
        });
        return readEpic(epic, projectId);
      },
      updateEpic: async (epicId, { archived, ...fields }) => {
        await transport.request("board.update_epic", {
          epicId,
          ...fields,
          ...(archived === undefined ? {} : { isArchived: archived }),
        });
      },
      deleteEpic: async (epicId) => {
        await transport.request("board.delete_epic", { epicId });
      },
      removeProject: async (projectId) => {
        await transport.request("board.remove_project", { projectId });
      },
      subscribe: (projectId, onChange, onMissed) =>
        transport.subscribe(`board:${projectId}`, onChange, () => onMissed?.()),
    },
    review: {
      getDiff: async (checkout, source) => {
        const params = { ...checkoutParams(checkout), source };
        let after: string | undefined;
        const files = new Map<string, HostDiffFile>();
        while (true) {
          const page = await transport.request("review.files", {
            ...params,
            ...(after === undefined ? {} : { after }),
          });
          if (page.isNotARepository) return null;
          for (const file of page.files)
            files.set(file.path, readDiffFile(file));
          after = page.after;
          if (after === undefined) {
            return {
              files: [...files.values()],
              base: page.base ?? null,
              threadId: page.threadId ?? null,
            };
          }
        }
      },
      getFileDiff: (checkout, source, { path, origPath }) =>
        readFile(transport, {
          ...checkoutParams(checkout),
          source,
          path,
          ...(origPath ? { origPath } : {}),
        }).catch(nullIfGone),
      listComments: async (threadId) => {
        let after: string | undefined;
        const comments: RemoteComment[] = [];
        do {
          const page = await transport.request("review.comments", {
            threadId,
            ...(after === undefined ? {} : { after }),
          });
          comments.push(...page.comments);
          after = page.after;
        } while (after !== undefined);
        return comments.map(readComment);
      },
      addComment: async (threadId, { id, createdAt: _, ...comment }) => {
        await transport.request("review.add_comment", {
          threadId,
          commentId: id,
          ...comment,
        });
      },
      editComment: async (threadId, commentId, body) => {
        await transport.request("review.edit_comment", {
          threadId,
          commentId,
          body,
        });
      },
      deleteComments: async (threadId, ids) => {
        await transport.request("review.delete_comments", {
          threadId,
          commentIds: [...ids],
        });
      },
      subscribeComments: (threadId, onChange, onMissed) =>
        transport.subscribe(`review:${threadId}`, onChange, () => onMissed?.()),
    },
    files: {
      listFolder: async (checkout, path) => {
        // By name: the folder can change between two pages.
        const entries = new Map<string, DirEntryInfo>();
        let after: number | undefined;
        do {
          const page = await transport.request("files.list", {
            ...checkoutParams(checkout),
            ...(path === null ? {} : { path }),
            ...(after === undefined ? {} : { after }),
          });
          for (const entry of page.entries)
            entries.set(entry.name, readFolderEntry(entry, path));
          after = page.after;
        } while (after !== undefined);
        return [...entries.values()];
      },
      search: async (checkout, query) => {
        const { files } = await transport.request("files.search", {
          ...checkoutParams(checkout),
          query,
        });
        return files.map(({ path, isBinary }) => ({
          name: path.slice(path.lastIndexOf("/") + 1),
          path,
          isDir: false,
          canOpen: isBinary !== true,
        }));
      },
      getChanges: async (checkout) => {
        const files: RemoteChangedFile[] = [];
        let after: string | undefined;
        do {
          const page = await transport.request("files.changes", {
            ...checkoutParams(checkout),
            ...(after === undefined ? {} : { after }),
          });
          if (page.isNotARepository) return null;
          files.push(...page.files);
          after = page.after;
        } while (after !== undefined);
        return readGitStatus(files);
      },
      readText: async (checkout, path, at) => {
        const { isCut, isBinary, ...text } = await transport.request(
          "files.text",
          { ...checkoutParams(checkout), path, ...at },
        );
        return { ...text, isCut: isCut === true, isBinary: isBinary === true };
      },
      readBytes: (checkout, path, options) =>
        readBytes(transport, { ...checkoutParams(checkout), path }, options),
    },
    git: {
      listBranches: async (checkout) => {
        // By name: another can be checked out between two pages.
        const branches = new Map<string, GitBranch>();
        let after: number | undefined;
        do {
          const page = await transport.request("git.branches", {
            ...checkoutParams(checkout),
            ...(after === undefined ? {} : { after }),
          });
          if (page.isNotARepository) return null;
          for (const branch of page.branches)
            branches.set(branch.name, readBranch(branch));
          after = page.after;
        } while (after !== undefined);
        return [...branches.values()];
      },
      listWorktrees: async (checkout) => {
        const { worktrees, isNotARepository } = await transport.request(
          "git.worktrees",
          checkoutParams(checkout),
        );
        return isNotARepository ? null : worktrees.map(readWorktree);
      },
      switchBranch: async (checkout, branch, base) => {
        const { threadId, checkoutPath } = checkout;
        await transport.request("git.switch", {
          ...checkoutParams(checkout),
          ...(threadId === null && checkoutPath !== null
            ? { worktreePath: checkoutPath }
            : {}),
          branch,
          ...(base === null ? {} : { base }),
        });
      },
      createWorktree: async (checkout, branch, base) => {
        const { path } = await transport.request("git.create_worktree", {
          ...checkoutParams(checkout),
          branch,
          ...(base === null ? {} : { base }),
        });
        return path;
      },
      deleteWorktree: async (checkout, path, isForced) => {
        await transport.request("git.delete_worktree", {
          ...checkoutParams(checkout),
          path,
          ...(isForced ? { isForced } : {}),
        });
      },
      deleteBranch: async (checkout, branch, isForced) => {
        await transport.request("git.delete_branch", {
          ...checkoutParams(checkout),
          branch,
          ...(isForced ? { isForced } : {}),
        });
      },
    },
    preferences: {
      get: async () =>
        readPreferences(await transport.request("preferences.get", {})),
      set: async (patch) =>
        readPreferences(
          await transport.request("preferences.set", writePreferences(patch)),
        ),
    },
    drafts: {
      get: async (of) => {
        const { draft } = await transport.request("drafts.get", draftPlace(of));
        return draft ? readDraft(draft) : null;
      },
      set: async (of, { text, attachments, updatedAt }) => {
        const saved = await transport
          .request("drafts.set", {
            ...draftPlace(of),
            text,
            updatedAt,
            ...(attachments.length > 0
              ? { attachments: attachments.map((a) => a.id) }
              : {}),
          })
          .catch(nullIfGone);
        // Its thread is gone, and so is what was written for it.
        return saved
          ? readDraft(saved.draft)
          : { text: "", attachments: [], updatedAt };
      },
      subscribe: (of, onChange, onMissed) =>
        transport.subscribe(
          draftsTopic(of),
          ({ updatedAt }) => onChange(updatedAt),
          () => onMissed?.(),
        ),
    },
  };
}

/** A file's pieces, one after the other, all of one and the same version. */
async function readBytes(
  transport: RemoteTransport,
  params: RemoteCheckout & { path: string },
  { signal, onProgress }: ReadOptions = {},
): Promise<Uint8Array> {
  for (let tries = 0; tries < FILE_TRIES; tries++) {
    const pieces: Uint8Array[] = [];
    let offset = 0;
    let version: string | undefined;
    while (true) {
      if (signal?.aborted) throw new Error("It was called off.");
      const piece = await transport.request("files.bytes", {
        ...params,
        offset,
      });
      version ??= piece.version;
      if (piece.version !== version) break;
      const bytes = fromBase64(piece.data);
      pieces.push(bytes);
      offset += bytes.length;
      if (offset >= piece.size) return joined(pieces, offset);
      // It was cut short just now.
      if (bytes.length === 0) break;
      onProgress?.(offset / piece.size, piece.size);
    }
  }
  throw new Error(KEEPS_CHANGING);
}

function joined(pieces: readonly Uint8Array[], size: number): Uint8Array {
  const all = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

/** All of a file's pages, of one and the same version of it. */
async function readFile(
  transport: RemoteTransport,
  params: RemoteMethods["review.file"]["params"],
): Promise<HostDiffFile> {
  for (let tries = 0; tries < FILE_TRIES; tries++) {
    let hunks: GitDiffHunk[] = [];
    let after: number | undefined;
    let version: string | undefined;
    while (true) {
      const page = await transport.request("review.file", {
        ...params,
        ...(after === undefined ? {} : { after }),
      });
      version ??= page.file.version;
      if (page.file.version !== version) break;
      hunks = joinHunks(hunks, page.hunks);
      after = page.after;
      if (after === undefined) return readDiffFile(page.file, hunks);
    }
  }
  throw new Error(KEEPS_CHANGING);
}

/** One piece after the other: the next one waits until the computer has the
 * last, so a slow network never has more than one under way. */
async function upload(
  transport: RemoteTransport,
  { name, size, read }: FileSource,
  { signal, onProgress }: AttachOptions = {},
) {
  const check = () => {
    if (signal?.aborted) throw new Error("It was called off.");
  };
  check();
  const { uploadId } = await transport.request("compose.upload_start", {
    name,
    size,
  });
  try {
    for (let offset = 0; offset < size; offset += PIECE_BYTES) {
      check();
      const end = Math.min(offset + PIECE_BYTES, size);
      const data = base64(await read(offset, end));
      await transport.request("compose.upload_piece", {
        uploadId,
        offset,
        data,
      });
      onProgress?.(end / size);
    }
    check();
    const { attachment } = await transport.request("compose.upload_finish", {
      uploadId,
    });
    return readAttachments([attachment])[0];
  } catch (e) {
    // Gone by itself if the connection is.
    transport
      .request("compose.upload_discard", { id: uploadId })
      .catch(() => {});
    throw e;
  }
}

/** In parts: a call takes only so many arguments. */
function base64(bytes: Uint8Array): string {
  const PART = 0x8000;
  let text = "";
  for (let i = 0; i < bytes.length; i += PART) {
    text += String.fromCharCode(...bytes.subarray(i, i + PART));
  }
  return btoa(text);
}

const fromBase64 = (data: string) =>
  Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

/** A project's root is its id here (`projectSummary`). */
export const projectParams = (projectRoot: string | null) =>
  projectRoot === null ? {} : { projectId: projectRoot };

const checkoutParams = ({
  threadId,
  projectRoot,
}: HostCheckout): RemoteCheckout => {
  if (threadId !== null) return { threadId };
  if (projectRoot !== null) return { projectId: projectRoot };
  throw new Error("There's no checkout to look at.");
};

const placeParams = ({ projectRoot, worktreePath }: NewThreadPlace) => ({
  ...projectParams(projectRoot),
  ...(worktreePath === null ? {} : { worktree: worktreePath }),
});

const mentionedFile = ({
  path,
  isDir = false,
}: {
  path: string;
  isDir?: boolean;
}) => ({
  path,
  isDir,
});

const mentionThread = ({
  id,
  title,
  taskNumber,
  isBoard,
  isSide,
}: MentionedThread): MentionThread => ({
  id,
  title: title ?? null,
  taskNumber: taskNumber ?? null,
  role: isBoard ? "project" : isSide ? "side" : null,
});

// What a phone isn't told is left as for a thread that has none.
const threadSummary = (thread: RemoteThread): ThreadSummary => ({
  id: thread.id,
  title: thread.title,
  projectId: thread.projectId,
  // The computer's folders are its own business: this only tells them apart.
  projectRoot: thread.projectId,
  updatedAt: thread.updatedAt,
  lastReplyAt: thread.lastReplyAt,
  done: thread.isDone === true,
  worktreePath: null,
  backend: null,
  model: null,
  effort: null,
  agentMode: null,
  permissionMode: null,
  role: thread.isBoard ? "project" : null,
  taskId: null,
  taskNumber: thread.taskNumber,
});

const projectSummary = ({
  id,
  name,
  lastOpenedAt,
  iconPath,
}: RemoteProject): ProjectSummary => ({
  id,
  rootPath: id,
  name,
  createdAt: lastOpenedAt,
  updatedAt: lastOpenedAt,
  lastOpenedAt,
  iconPath: iconPath ?? null,
  listPosition: null,
});
