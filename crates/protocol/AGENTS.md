# crates/protocol

The shapes that cross a boundary:

- **the host API** (`registry.rs`): the methods and topics of the AI Leash that
  runs the threads, for the desktop's window and for phones. How to add one is in
  `crates/AGENTS.md`, "The host API";
- **protocol 1** (`remote.rs`): who a phone is and what its notifications are
  made of. It's all that the released phone apps know.

The window ships with its backend, so what only the window gets can change
freely: the registry's `Local` lines. **A phone doesn't**: it's
updated apart from the desktop, so everything else has to work between builds
some versions apart, whichever is the older. These are the rules for that.

## The host API: what may change

**Add anything. Remove only what the generated type marks optional. Never
rename or retype.** That holds for every type a method or topic that isn't
`Local` can reach, once a release has it.

- **What may ever go away is optional from its first release**: an `Option`, or
  skipped when it's empty, so that the generated type says `field?: T`. `tsc`
  then makes every reader deal with its absence. A field that isn't optional is
  there for good.
- **What's added to a released type is optional**: an older build doesn't send
  it. In params its absence means what it meant so far.
- **Absent is the safe value.** A flag nobody sends must not read as "done" or
  "allowed": name it for the case the reader has to act on, or make it an error
  with `data`, or an `outcome` that's always there.
- **Absent means none, never `null`.** `null` is only for a patch, where it
  clears.
- **Every enum has `#[serde(other)] Unknown`**, also what's tagged with `type`,
  and an unknown one is ignored. Nothing has `deny_unknown_fields`.
- **Never change what something means.** Another meaning gets another name.
- **The prompts' shapes are released** (`prompts.rs`): phones get a prompt's
  `request` as the window does, since protocol 1. So they're under this rule
  too, whatever else moves.

The tests in `src/fixtures.rs` hold all of it but the meaning. They read
`fixtures/host-api/`: examples of the params, results, states and events of
every method and topic that isn't `Local`, and of the envelope. Each is
compared with the generated TypeScript type, read back without each optional
key in turn, and with a key nobody knows. A test fails until a new method has
its examples and every key has been in one.

**Once a release has an example, leave it as it is** and add another for what's
new. It's what an older build sends.

## Protocol 1: frozen

The messages in `remote.rs` stay as they were released. New things go into the
host API (`envelope.rs`), whose messages share the WebSocket: their `type`s are
`request`, `response`, `subscribe`, `unsubscribe` and `event`. `welcome` names the
methods and topics there are; what has to change here (a fix, a refusal) follows the rules below.
It's written three times, and a change goes into all of them: here,
`packages/core/src/remote/` (`messages.ts`, what each message means, and
`read.ts`) and the phone's Kotlin (`Protocol.kt`, `HostState.kt` in
`apps/mobile/src-tauri/plugins/host-link`).

### Changing a message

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

### Encryption

Every connection is encrypted. It can't be a feature: `hello` has the phone's
token, so it has to be there before anything is said. An unencrypted phone only
hears to update, in protocol 1's `refused` (`phone_too_old`), which the released
apps know: never change that message's shape. A phone that meets a computer that
can't encrypt says so. It opens a plain WebSocket only to ask that, and says
nothing over it: a computer that can encrypt says so in that handshake
(`TLS_HEADER`).

### Breaking changes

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

### Fixtures

`fixtures/` has every message as JSON (`host-api/` in it is the host API's). `tests/remote.rs`, `remote.test.ts` in
core and the plugin's `ProtocolTest` and `HostStateTest` all read them.

- **`host.json`, `client.json`**: all of them, as sent today. Add to these
  with every change; the tests compare them with what's really sent.
- **`older/`**: as the first builds sent them. Never edit these. When a
  version of the protocol ends, copy its fixtures here first.
- **`newer/`**: made up, with fields, types, enum values and features nobody
  knows. A new enum gets an unknown value here.
