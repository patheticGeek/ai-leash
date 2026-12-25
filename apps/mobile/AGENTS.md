# apps/mobile

`@ai-leash/mobile`: AI Leash on an Android phone, a Tauri v2 app. It's a
**remote client only** to one or more desktop AI Leashes: it never runs an agent and
stores nothing but its own settings and pairing. `docs/features/mobile.md`
says what it does, `docs/features/connectivity.md` has the desktop's side
(`crates/core/src/remote/`); the repo root's `AGENTS.md` has the repo-wide
context. Paths here are relative to `apps/mobile/`.

## Layout

```
src/              containers only, no markup (Biome, as in apps/desktop):
                  App (which screen), Thread (an open one),
                  NewThread (starting one), Board (a project's), Task
                  (one of its tasks), NewTask (making one), Diff (what changed
                  in a checkout), Files and File (its files, and one of them),
                  FileLinks (what's linked to or mentioned opens there),
                  Git (branches and worktrees),
                  useRelatedThreads (its sub-agents and side threads),
                  useDoneThreads (the done ones, a page at a time),
                  useThreadRow (an open thread's row, also a done one's),
                  useWriting (the message box: sending, the queue, commands),
                  useNewThread (the same for a thread that isn't there yet),
                  newThreadSettings (what's picked for it, beside its draft),
                  useThreadActions (renaming, finishing, deleting: from the
                  list and from a thread),
                  useMentionThread (a thread in the message written last),
                  useProjectActions (removing one), useProjectIcons,
                  useUsageLimit (resuming after one, or not), useQuotas (how
                  much of their limits the agents have used, and which are on Home),
                  useBoardView (how each board was left),
                  devicePreferences (the phone's own, under one key: how
                  things are listed, the hints, the message box's height),
                  boardAccess (what may be done on it), useTask (an open task),
                  useTaskAgent (who is to work on one), useFinishTask,
                  useDiff (the files that changed and their lines), useReview
                  (the comments on them, and sending those),
                  useFiles (the tree, the search and what git says), useFile
                  (what's in one), useGit (the lists, and the row in Tools), useCheckout (which one, and whose),
                  newTaskDraft, useAnswer (one answer of the computer's, and
                  asking again),
                  newThreadHints, useAttaching (files for either),
                  access (why the phone may not), errors,
                  useMessageOptions (who answers), drafts (what's typed,
                  shared with the computer), stored (what the phone keeps
                  per computer), pickFiles (Android's picker),
                  connection (what the screens say of it, sending an answer),
                  useScreen (history, for Android's back),
                  useAppUpdate (how far behind its newest release the app
                  is: the banner, reminder and block; About)
src/link/         hostLink (the interface), nativeLink (the plugin),
                  browserLink (the demo in a browser and in the tests),
                  hostClient (asks a computer for something, or follows it),
                  demoRpc (what the demo answers to that), demoThreads
                  (what's in its threads), demoWriting (what the user writes
                  there), demoNewThread (the threads they start), demoThreadActions (what they do to
                  a thread itself), demoUsage (usage limits),
                  demoBoard (the projects' boards), demoReview (what changed),
                  demoFiles and demoMedia (the files), demoGit (branches and worktrees),
                  demoPreferences, demoDrafts,
                  demoAgents (who can answer)
src/host/         threadHosts (each computer's open threads, for the page),
                  remoteHost (one computer's `HostApi`, for
                  `@ai-leash/client`), over a RemoteTransport: its request
                  channel (hostClient); fakeTransport for tests
src-tauri/src/    a window per Android activity, and whether it's a dev build
src-tauri/plugins/host-link/   the Tauri plugin, all Kotlin:
  Links, Link       the connections, one per computer, and their state: once
                    per process
  Protocol          which versions of the messages it speaks
  HostState         what a computer said, message by message
  Computer, LinkStore   what the phone remembers of each computer
  DeviceId          what it names itself to one: a secret, never shown or logged
  LinkService       the foreground service that keeps the process up
  Backoff, RetryClock   how long until the next try, and what calls it
  Transport, DemoTransport   a WebSocket, or the script in
                    assets/demo-host.json
  CertificatePin    which computer the WebSocket may be to
  Discovery         the computers on the network, for the Connect screen
  Photos, PhotoProvider   what the camera app takes for an attachment, until
                    the page has read it
  Notifications, Status (the ongoing one's words), Takeover, Access, HostLinkPlugin (the commands)
  Screens           what the activities tell the plugin: which computer they
                    were opened for
src-tauri/gen/android/   the Android project. Checked in and edited by hand:
                  the manifest, MainActivity, TakeoverActivity, SystemBars
```

The screens are `@ai-leash/ui/mobile`, in the phone's own theme (`phoneTheme`, which
`main.tsx` gives `UiRoot`); the messages and the state they add up
to are `@ai-leash/core/remote`.

## Commands

```bash
pnpm --filter @ai-leash/mobile dev          # the demo in a browser, port 1440
pnpm --filter @ai-leash/mobile test
export ANDROID_HOME=~/Android/Sdk NDK_HOME=~/Android/Sdk/ndk/<version>
pnpm --filter @ai-leash/mobile android:apk  # debug APK, arm64
pnpm --filter @ai-leash/mobile tauri android build --apk --target aarch64  # release
cd src-tauri && cargo check                 # the Rust side, on this machine
cd src-tauri/gen/android && ./gradlew :tauri-plugin-host-link:testDebugUnitTest
```

The APK lands in
`src-tauri/gen/android/app/build/outputs/apk/universal/debug/`. Gradle needs
the JDK in Android Studio (`JAVA_HOME=/opt/android-studio/jbr`); the Tauri
CLI finds it by itself. Its Rust library is stripped; the one with symbols is
`target/aarch64-linux-android/debug/libai_leash_mobile_lib.so`, for `ndk-stack`.
Android's packaging leaves the space of what a build replaces in the APK, so to
measure its size, delete the APK and `app/build/intermediates/incremental` first.

A release build is unsigned (`universal/release/app-universal-release-unsigned.apk`)
unless the environment has the key. Its password is only in the user's password
manager and the repo's secrets, never in a file, so they type it in:

```bash
read -rs ANDROID_KEYSTORE_PASSWORD && export ANDROID_KEYSTORE_PASSWORD
export ANDROID_KEYSTORE_FILE=/path/to/the.jks ANDROID_KEY_ALIAS=ai-leash
# Gradle's configuration cache would save the password (encrypted) in .gradle/.
export GRADLE_OPTS=-Dorg.gradle.configuration-cache=false
pnpm --filter @ai-leash/mobile tauri android build --apk --target aarch64
```

Never commit, print or ask for a key or a password. `.github/workflows/build-android.yml` builds and
releases it; "Releases" in `docs/features/mobile.md` has the versions and the key.

## Rules

- **A sheet, and each page of it, is a step in the history** (`useSheet` in
  `src/useScreen.ts`), so that Android's Back closes a page and then the sheet. A view asks
  with `onSheetChange(name)`, `(null)` for a step back, or `(null, true)` to close it with
  the pages under it.

- **The connection lives in Kotlin, not in the page or in Rust.** Android
  ends the page whenever it likes and starts the service again without either.
  Anything that must work with no screen open (notifications, the takeover,
  reconnecting) goes in the plugin; a screen only shows `Links`' state, which
  comes whole with every change.
- **Waiting must cost nothing.** A computer can be off for days: no wake lock,
  timer or open socket outlives an attempt, and the ongoing notification
  changes only when `Status` does. Never post one of its own for a retry.
- **Two activities, one page.** `TakeoverActivity` can be the first to start.
  `src-tauri/src/lib.rs` gives each activity Android starts a window
  (`RunEvent::ActivityRequested`, Tauri 2.13) and the page asks `screen_role`
  which it's in.
- **Tauri ties a plugin to the first activity of the process**, which the
  service outlives. A command that opens or closes something on the screen it
  came from goes through `on_screen` in the plugin's `src/lib.rs` and uses
  `presentingActivity(invoke)`; `MainActivity` handles Back itself.
- `HostState.apply` (Kotlin) and `applyHostMessage` (core) do the same to a
  state: change both. A new message goes into core's `messages.ts` first,
  then into `crates/protocol/src/remote.rs`.
- **What a screen asks for or follows doesn't touch Kotlin.** It's a method or
  topic (`rpc.ts` in core) through `hostClient`, and the plugin passes the
  answers and events on unread. Only what has to work with no screen open is
  a message `HostState` reads.
- **The computer's app can be older or newer than this one.** Read
  `crates/protocol/AGENTS.md` before changing a message. Kotlin passes on what a
  computer said as it came; core's `read.ts` makes it safe for the screens.
- A release build is shrunk by R8, a debug build isn't: Kotlin that's only
  reached by reflection needs a `-keep` in the plugin's `consumer-rules.pro`.
- `demo-host.json` is played by the phone and by `browserLink`, and
  `demoThreads.ts` has its threads' transcripts. It's made-up data: never real names, paths or addresses.
- The Rust side is part of the repo's Cargo workspace: one `Cargo.lock`, the
  `[profile.*]`s and `target/` are at the repo's root. So one version of Tauri
  serves this app and `apps/desktop`. The CLI refuses a build whose Tauri
  crate and `@tauri-apps/api` differ, so update both, in both apps, together.
- After changing `packages/theme/public/logo.svg`: `pnpm tauri icon
  ../../packages/theme/public/logo.svg`, then keep only `32x32.png`,
  `128x128.png` and `icon.png` in `src-tauri/icons/`.
