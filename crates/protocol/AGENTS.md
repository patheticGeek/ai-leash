# crates/protocol

The shapes that cross a boundary: the events the backend sends its own
frontend, and `src/remote.rs`, what the desktop and the phone say to each
other. The frontend ships with the backend, so its events can change freely.
**The phone doesn't**: it's updated apart from the desktop, so every message in
`remote.rs` has to work with an app some versions older or newer. These are
the rules for that.

It's written three times, and a change goes into all of them: here,
`packages/core/src/remote/` (`messages.ts`, what each message means, and
`read.ts`) and the phone's Kotlin (`Protocol.kt`, `HostState.kt` in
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
