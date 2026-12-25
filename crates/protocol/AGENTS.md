# crates/protocol

The shapes that cross a boundary: the events the backend sends its own
frontend, and `src/remote.rs`, what the desktop and the phone say to each
other. The frontend ships with the backend, so its events can change freely.
**The phone doesn't**: it's updated apart from the desktop, so every message in
`remote.rs` has to work with an app some versions older or newer. These are
the rules for that.

It's written three times, and a change goes into all of them: here,
`packages/core/src/remote/` (`messages.ts`, what each message means,
`rpc.ts` and `read.ts`) and the phone's Kotlin (`Protocol.kt`, `HostState.kt` in
`apps/mobile/src-tauri/plugins/host-link`).

## Changing a message

- **Only add.** Never rename, remove or retype a field, a `type` or an enum
  value, and never change what one means. A different meaning gets a new name.
- **A new field is optional**, with a default that means what its absence
  meant so far: `#[serde(default)]` here, a fallback in `read.ts`.
- **A new message or enum value may be ignored** by the reader. A `type` it
  doesn't know is skipped, and logged once in a debug build. An unknown thread
  state shows as idle, an unknown kind of prompt as "Answer on your computer",
  an unknown refusal by its `message`. So every prompt has `request.id` and
  `request.threadId`, and every enum here a `#[serde(other)] Unknown`.
- **What the other side has to act on goes behind a feature**: a name in
  `FEATURES`, listed in `hello` and `welcome`. The sender leaves out what the
  other didn't list, in `HostMessage::limited_to`. Do this also for an enum
  value that is wrong to ignore. A side without `features` is from before the
  list, and has `UNLISTED_FEATURES`: never add to those. Never drop a feature
  from the list either while a supported version may count on it.
- **Never reject what you don't know**: no `deny_unknown_fields`, no `else ->
  error`.

## Before the first message

Encryption can't be a feature: `hello` has the phone's token, so the phone has to
know before it says one. It tries TLS first, on the same port. A computer that
can do it says so in the plain handshake too (`TLS_HEADER`), and the phone then
hangs up without a word. Both sides keep speaking plain WebSocket, the phone only
to a computer it knows no certificate of, for as long as a supported version of
the other can't encrypt. **Anything beyond what an old phone can do needs an
encrypted connection**: `Rpc` in `core/src/remote/rpc.rs` refuses every request
and subscription on another. A new message has to check `is_encrypted` itself, in
`connection` in `server.rs`.

## Methods and topics

What a screen of the phone asks for or follows is no new message: it's a method
or a topic in `src/rpc.rs` and `rpc.ts` (what's in a thread: `transcript.rs` and
`transcript.ts`; writing in one: `compose.rs` and `compose.ts`; starting one: `new_thread.rs` and
`newThread.ts`; what's done to one itself: `thread_actions.rs` and `threadActions.ts`;
usage limits: `usage_limits.rs` and `usageLimits.ts`; a project's board: `board.rs` and `board.ts`;
what changed in a checkout, and the comments on it: `review.rs` and `review.ts`;
a checkout's files: `files.rs` and `files.ts`; its branches, and its project's worktrees:
`git.rs` and `git.ts`; the computer's own preferences: `preferences.rs` and `preferences.ts`;
what's written in the message boxes: `drafts.rs` and `drafts.ts`), carried by `request` and `subscribe`.
The rules above hold for what goes in and comes out, and:

- **A method is named `<feature>.<what>`**, and a topic belongs to a feature too
  (`Topic::feature`, `featureOf`). A new group is a new feature. One added to a
  group that's already out is answered `unknown_method` by older computers, so
  the phone has to do without it.
- **They're shapes of their own**, in `rpc.rs` and `transcript.rs`: never a type of one of the
  desktop's commands or events, which change freely.
- **Params, results and payloads are objects**, also with nothing in them, so
  they can get more fields. An event has a `type`, and one that's unknown is
  skipped.
- **A thread in one is limited too** (`RemoteThread::limited_to`):
  `HostMessage::limited_to` doesn't look into a `result` or `payload`.
- **`type` is written first.** The phone's service passes these on unread and
  tells them by how they begin; any other order works, but costs it a parse.
- The computer's side is a line in `route` in `crates/core/src/remote/rpc.rs`, with
  the access it needs (`compose.…`, `new_thread.…`, `thread_actions.…`, `usage.…`, `board.…`, `review.…`, `files.…`, `git.…`, `preferences.…` and `drafts.…` have their own `route`, in
  `compose.rs`, `new_thread.rs`, `thread_actions.rs`, `usage_limits.rs`, `board.rs`, `review.rs`, `files.rs`, `git.rs`, `preferences.rs` and `drafts.rs`). The demo's answer is in `apps/mobile/src/link/demoRpc.ts`, or
  `demoWriting.ts` for `compose.…`, `demoNewThread.ts` for `new_thread.…`,
  `demoThreadActions.ts` for `thread_actions.…`, `demoUsage.ts` for `usage.…`, `demoBoard.ts` for `board.…`, `demoReview.ts` for `review.…`, `demoFiles.ts` for `files.…`, `demoGit.ts` for `git.…`, `demoPreferences.ts` for `preferences.…` and `demoDrafts.ts` for `drafts.…`.

## Breaking changes

Only for what can't be added. The new behaviour gets the next `PROTOCOL`
(`NEWEST` in `Protocol.kt`), and both sides speak the highest version they have
in common. **The two versions before it keep working**: `MIN_PROTOCOL`
(`OLDEST`) never gets closer than two below `PROTOCOL`. It stays 1 until there
is a version 4.

`protocol` stays a plain number, the newest version, with `minProtocol` beside
it: the first builds of both apps read it as one.

With no version in common the desktop refuses with `phone_too_old` or
`desktop_too_old`, and the phone says which app to update and stops trying.
While they have one, but not the same newest, the phone's home screen says which app
is behind. So a new `PROTOCOL` asks every user of an older phone app to update:
don't raise it for what can be added.
Keep `refused` and its `reason` and `message` as they are in every version:
it's the one message that has to get through.

## Fixtures

`fixtures/` has every message as JSON. `tests/remote.rs`, `remote.test.ts` in
core and the plugin's `ProtocolTest` and `HostStateTest` all read them.

- **`host.json`, `client.json`**: all of them, as sent today. Add to these
  with every change; the tests compare them with what's really sent.
- **`older/`**: as the first builds sent them. Never edit these. When a
  version of the protocol ends, copy its fixtures here first.
- **`newer/`**: made up, with fields, types, enum values and features nobody
  knows. A new enum gets an unknown value here.
