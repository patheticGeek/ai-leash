// @ai-leash/core/remote: how the phone app talks to a desktop AI Leash. The
// messages, the state they add up to, and the address the user types.

export type { ParsedAddress } from "./address.ts";
export { parseHostAddress } from "./address.ts";
export type {
  ClientMessage,
  HostMessage,
  RemoteHost,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";
export { REMOTE_PROTOCOL } from "./messages.ts";
export type { RemoteState } from "./state.ts";
export {
  applyHostMessage,
  EMPTY_REMOTE_STATE,
  promptThreadId,
  waitingCount,
} from "./state.ts";
