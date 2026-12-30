// @ai-leash/core/remote: how the phone app talks to a desktop AI Leash. The
// messages, the state they add up to, and the address the user types.

export type { ParsedAddress } from "./address.ts";
export { parseHostAddress } from "./address.ts";
export type { ListedProject, Lists } from "./lists.ts";
export { pushedLists } from "./lists.ts";
export type {
  ClientMessage,
  HostMessage,
  Offer,
  RemoteAccess,
  RemoteHost,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";
export type { ProtocolSide, ProtocolVersions } from "./protocol.ts";
export { olderApp } from "./protocol.ts";
export { readRemoteState } from "./read.ts";
export type { AnswerablePrompt, RemoteState } from "./state.ts";
export {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  isAnswerable,
  promptThreadId,
  supports,
  waitingCount,
} from "./state.ts";
