// @ai-leash/core/remote: how the phone app talks to a desktop AI Leash. The
// messages, the state they add up to, and the address the user types.

export type { ParsedAddress } from "./address.ts";
export { parseHostAddress } from "./address.ts";
export type {
  BoardMethods,
  BoardTopicEvent,
  RemoteBoard,
  RemoteBoardSummary,
  RemoteEpic,
  RemoteTask,
  RemoteTaskAgent,
  RemoteTaskDetails,
  RemoteTaskThread,
} from "./board.ts";
export {
  readEpic,
  readTask,
  readTaskAgent,
  writeTaskAgent,
} from "./board.ts";
export type {
  AgentModels,
  Choice,
  Choices,
  ComposeMethods,
  ComposeOptions,
  ComposePick,
  ComposeTopicEvent,
  MentionedThread,
  PermissionChoice,
  RemoteQueuedMessage,
} from "./compose.ts";
export type {
  DraftsMethods,
  DraftsTopic,
  DraftsTopicEvent,
  RemoteDraft,
  RemoteDraftPlace,
} from "./drafts.ts";
export { draftPlace, draftsTopic, readDraft } from "./drafts.ts";
export type { FilesMethods, RemoteChangedFile } from "./files.ts";
export { readFolderEntry, readGitStatus } from "./files.ts";
export type { GitMethods } from "./git.ts";
export { readBranch, readWorktree } from "./git.ts";
export type {
  ClientMessage,
  DoneThreads,
  HostMessage,
  Offer,
  RemoteAccess,
  RemoteHost,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";
export type {
  NewThreadMethods,
  NewThreadProject,
  NewWorktree,
  RemoteWorktree,
} from "./newThread.ts";
export type {
  PreferencesMethods,
  RemotePreferences,
  RemotePreferencesPatch,
  RemoteThreadDefaults,
  SendsToPhones,
} from "./preferences.ts";
export { readPreferences, writePreferences } from "./preferences.ts";
export type { ProtocolSide, ProtocolVersions } from "./protocol.ts";
export { olderApp } from "./protocol.ts";
export { readRemoteState } from "./read.ts";
export {
  readAttachments,
  readQueue,
  readRateLimit,
  readThreadEvent,
  readTranscript,
  readUsage,
} from "./readTranscript.ts";
export type {
  RemoteCheckout,
  RemoteComment,
  RemoteDiffFile,
  RemoteDiffSource,
  RemoteHunk,
  ReviewMethods,
  ReviewTopicEvent,
} from "./review.ts";
export { joinHunks, readComment, readDiffFile } from "./review.ts";
export type {
  DoneBefore,
  RemoteMethod,
  RemoteMethods,
  RemoteSideThread,
  RemoteSubAgent,
  RemoteTerminal,
  RemoteTopic,
  RpcError,
  RpcErrorCode,
  TopicEvent,
} from "./rpc.ts";
export {
  featureOf,
  MAX_MESSAGE_BYTES,
  readResult,
  readRpcError,
  readTopicEvent,
} from "./rpc.ts";
export type { AnswerablePrompt, RemoteState } from "./state.ts";
export {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  isAnswerable,
  promptThreadId,
  waitingCount,
} from "./state.ts";
export type {
  FinishConfirmation,
  ThreadActionsMethods,
} from "./threadActions.ts";
export type {
  RemoteAttachment,
  ThreadTopicEvent,
  TranscriptItem,
} from "./transcript.ts";
export type { AgentQuota, UsageMethods } from "./usageLimits.ts";
export { readQuota } from "./usageLimits.ts";
