# One host API for the window and phones

Plan, 25 Dec 2026. Epic "Mobile remote client". It comes before Tasks 191–193 (Actions, terminals, settings on the phone), which are then built once, on this.

## Why

Today every capability is written up to five times:

1. a Tauri command for the window;
2. a protocol method for phones;
3. a TypeScript mirror;
4. a hand-kept reader map (`rpc.ts`);
5. one `HostApi` implementation per app.

Threads are also translated from the window's events to the phone's in Rust, and back again in TypeScript. Doing everything twice doubles the bugs and the upkeep, and the two sides drift apart.

**The goal:** declare each method and topic once in Rust. Generate its TypeScript types from that declaration, run it through one router, and reach that router two ways: Tauri IPC for the desktop window and the WebSocket for phones. A new capability is then one Rust declaration, one handler, and one call site in the UI.

**When:** nothing in the request channel is released yet. Only the answer-only protocol 1 on `master` is. So its shape is still free, and this is the last cheap moment to fix it. The host API branches and the phone PRs rebased on them (#355 to #366) go to `master` in **one** push. Every push to `master` publishes a release, so merging the PRs one by one would publish five protocol states that all need supporting afterwards.

## Research behind it

The full write-ups are outside the repo, in `/tmp`.

| Piece | Finding |
|---|---|
| Inventory | 163 desktop commands: 106 belong in the shared API, 38 make sense only in the desktop process, 19 duplicate another command. Of the 106, 70 already have a phone method, 6 are partly covered and 30 have none. Actions, terminals and agent settings are the big gaps. Three globals assume a single client: `state.project_root`, `state.view_root` (with its one file watcher), and the project list the window pushes to the host. |
| Design review | A prototype of the registry (two crates) compiles and runs, and refuses to build when a handler is missing. `ts-rs` produces correct types from the real `transcript.rs`. A simulation of the thread event model ends wrong 0 times out of every interleaving, as long as the host saves before it emits. |
| Shape comparison | For most areas the phone's shape becomes the shared one, with fields added. Three areas need new shapes: thread history and live events, naming a checkout, and background terminals. Prompts are already shared and released. |
| Streaming spike | A Tauri Channel streams replies as well as today's `emit`, and better under load if the host coalesces. Branch `spike/host-channel`. |

### Streaming spike, in short

The spike ran in the real app (WebKitGTK, 60 Hz). All 122 runs arrived complete and in order.

- **At model speeds the paths can't be told apart.** A 20k-token reply at 150 tok/s reached the screen in 15 ms at the median and 54 ms at p95, through both `emit` and a Channel.
- **Under a burst of 50,000 small chunks**, a Channel with coalescing took 32 ms against `emit`'s 640 ms. The worst frame was 18 ms against 248 ms, and CPU use was about 13 times lower.
- **`emit` is faster only for messages of 8 KB or more**, and both still finish within a frame.
- **The real cause of jank is drawing, not transport.** A long reply costs about 1.1 cores, whichever path carries it. That was Task 214: a streaming reply is now drawn block by block (`markdownBlocks.ts` in `packages/ui`), so a chunk costs what its last block does.

Pitfalls the design has to handle:

- Messages of 8 KB or more can arrive out of order across channels, and even before the answer to a command that was sent later.
- A reloaded page leaves its old channel alive, and `send` still returns `Ok`.
- Neither path pushes back on a fast sender.
- Acknowledging every message more than doubles CPU use.

## The design

### Registry

Each method is one line in `crates/protocol`: its name, params type, result type and access level.

```rust
methods! {
    /// A page of a thread's saved items, newest first.
    "threads.page" ThreadsPage(ThreadPageParams) -> ThreadPage, Read;
    /// Sends a message. The same `messageId` twice is one message.
    "threads.send" ThreadsSend(SendParams) -> Empty, ReadWrite;
    /// Which threads the window shows.
    "window.set_visible" WindowSetVisible(ThreadIds) -> Empty, Local;
}
topics! {
    "thread" ThreadTopic(ThreadParams) -> ThreadSnapshot, ThreadEvent, Read;
}
```

From that one list:

- `crates/core` implements `Handle` for each method next to the code that does the work, and the router's `match` is generated. A missing handler is a compile error.
- **Access is set per method:** `Read < ReadWrite < Local`. Users still see two levels; `Local` means "only the desktop window" (pairing, phone access, `set_visible`). Phones never see `Local` methods.
- Handlers receive the caller (`Window` or `Phone { id, access }`), so rules such as "a Read phone doesn't get git-ignored file contents" stay inside the handler.
- TypeScript types come from `ts-rs`: `HostMethods`, `HostTopics` and `METHOD_ACCESS`, plus a separate `hostLocal.ts` that only the desktop imports. The hand-written mirrors and the `RESULTS` map go away.
- Shell-only things stay plain Tauri commands, because they aren't host capabilities: dialogs, the embedded browser, open in an IDE, updates, fonts, and raw bytes.

### Envelope

The app's own `{"type": …}` framing stays. It's released, and Kotlin routes messages on it without parsing them.

```jsonc
// client → host
{"type":"request","id":"<uuid>","method":"threads.send","params":{…}}
{"type":"subscribe","id":"<uuid>","topic":"thread","params":{"threadId":"…"}}
{"type":"unsubscribe","id":"<uuid>"}
// host → client
{"type":"response","id":"…","result":{…}}            // or "error":{code,message,data?}
{"type":"event","id":"…","state":{…}}                // first, and whenever it starts over
{"type":"event","id":"…","events":[{…},{…}]}         // a batch, in order
{"type":"event","id":"…","error":{code,message}}     // ended or refused
```

- **Client rule:** `state` replaces what the client holds, `events` apply on top, and `error` ends the subscription. This fixes today's lost refusals and removes the guesswork about where saved history ends and live events begin.
- **Params and results are always objects**, so keys can be added, and removed under the rule below.
- A message the host can't read is answered `invalid_request`, and a panic is answered `internal`. Today both are left unanswered until the phone's 65 s timeout.
- **A repeated request id means the same request.** For `ReadWrite` methods the host remembers running and recent answers per device for a few minutes, so a retry after a reconnect can't send a message or create a task twice. Work always runs to its end; a timeout or disconnect only stops the waiting.
- **`welcome` lists `methods` and `topics`, generated from the registry.** The page asks `supports("board.create_task")`. Kotlin's feature list shrinks to the pushes it handles itself, so a new method group never needs a native change.

### Thread events

One shape serves the window, phones and saved history. Every item has an id, and every event names the item it changes:

```rust
pub enum ThreadEvent {
    Item { item: ThreadItem },                          // new or changed: the whole item
    Text { item_id: ItemId, at: u32, text: String },    // more of a reply or thought
    Output { item_id: ItemId, output: String },         // all a running call has said so far
    Info { info: ThreadInfo },                          // the whole info, each time
    #[serde(other)] Unknown,
}
```

The 27 window events map onto these four. The host has to **save before it emits**, which the native agent already does and ACP turns must swap to. Gaps to close, from the shape comparison:

1. **Ids are `{ messageId: number, part: number }`, not strings**, so they sort correctly.
2. **A cut item carries `isCut` and gets no `Text` events.** Otherwise `at` points past the end and the client resubscribes forever.
3. **A `tool` item gains `subAgent?`**, and the host saves the call id with the sub-agent, so the nested transcript survives a reload.
4. **`ThreadInfo` is sent whole each time; a missing field means none:** `runningSince?`, `lastTurn?`, `usage?`, `rateLimit?`, `sessionLost?`, `isHistoryHidden?`, `systemPrompt?`. The same host function fills `RemoteThread.state`.
5. **A plan without content is a tombstone.**
6. **Fields that arrive late (report, turn time) live on the short `user`/`turn_start` item**, not on the long reply.
7. **Database rows hold the desktop's JSON** (plans, agent switches, quota pools). Either keep the stored structs separate or add `serde(alias)`, so old rows keep loading.

Host fixes this needs:

- ACP saves before it emits, and saving returns the row id.
- The native agent's thinking gets saved.
- A retry sends the emptied reply item.
- The latest output of each running call is kept in memory, for `state`.

On the client, the 17-case reducer becomes three cases: upsert, append-at and patch. `replay.ts`, `keepsLateHistory`, `resyncOnDone`, `onMissed`, `onReplaced` and Rust's `transcript::event` all go. `PanelEntry` gains an `id`, so `packages/ui` hardly changes. The demo's scenarios get converted by a script.

### Streaming to the window

From the spike:

- **One Channel per window, carrying every subscription as `{id, events[]}`**, so order holds across topics. Three Tauri commands lead to it: `host_request`, `host_subscribe` and `host_unsubscribe`. A fourth, `host_ack`, only says how much arrived.
- **Each subscriber has its own queue and pump.** Whatever is waiting is joined and sent at most every 8 ms, and the first event after a quiet spell goes at once. Text for the same item is joined; for `item`, `output` and `info`, only the latest per item is kept. If the queue still overflows, it's emptied and a fresh `state` follows, and no other subscription notices. Phones get the same queues, which replaces the shared 256-event broadcast where one busy topic ended every subscription.
- **A batched ack, about once per frame,** limits memory. The host sends twice at most before the first of the two is acked, and messages keep coalescing while it waits.
- **Subscriptions are tied to the page load**, so a reload or a new connection drops the old ones.
- **All answers go through the same channel**, after everything told before them. That avoids the 8 KB reordering, and a caller never has to work out which answers may overtake an event.

### Conventions

- **Paging:** one `cursor` in and `nextCursor` out, as opaque text. This replaces five paging styles.
- **Empty results:** one `Empty` type, replacing six.
- **Times:** `…At` is epoch seconds. Where finer precision is needed, the name says so: `…AtMs` (drafts, comments).
- **Absent and null:** absent means none. `null` appears only in a patch, where it means "clear it", including clearing a pick.
- **Project ids:** `projectId` is always an id, and `rootPath` is separate. The case where an id is a path ends.
- **Confirming:** a confirmation names what was confirmed (`confirmedTaskId`), never a bare flag.
- **Picks:** one `ThreadPick { agent, model, effort, mode, permission }`, replacing seven spellings, with permission written `ask_first`.
- **Checkouts:** one `CheckoutRef { threadId?, projectId?, worktreePath? }` in every files, review and git method.
- **Money:** `{ amount, unit }`.
- **Unambiguous names:** `isBinary` is split into three names, and `worktree` becomes `worktreePath`.
- **Groups follow what is acted on:** `threads`, `composer`, `queue`, `uploads`, `board`, `projects`, `review`, `files`, `git`, `usage`, `preferences`, `drafts`.

### Compatibility rule

**Add anything. Remove only what the generated type marks optional. Never rename or retype.** This is your "params as objects" stance, made safe:

- Every result field that might ever go away is an `Option`, or is skipped when empty, from the first release. `ts-rs` then writes it as `field?: T`, and `tsc` forces every reader to handle its absence.
- A flag's absence must be its safe value. `needsConfirmation` breaks that today: a missing key reads as "task finished". It becomes an error with `data`, or a required `outcome`.
- Lists default to empty in one generic reader.
- A fixture test drops each optional key in turn and reads the result.

These rules replace the "only add" rule in `crates/protocol/AGENTS.md`. They cover every type reachable from a method that isn't `Local`, not only phone types. The released protocol-1 messages stay frozen as they are.

## Decisions

Made on 26 Dec 2026:

1. **The compatibility rule above**, not "only add".
2. **Every shared desktop command moves** onto the registry before the merge: all 106 of them, including Actions, terminals, agent settings and file edits. The 38 that only make sense in the desktop process become `Local` methods or stay plain Tauri commands. The 19 duplicates fold into the command that covers them.
3. **The window's thread list works like the phone's:** active threads, then pages of done ones, through one list method.
4. **Background terminals get the new shape** in the first release.
5. **The host owns the project list.** The window reads the `projects` topic, and reordering is a method.
6. **The host API is built first, off `master`, and the phone PRs move on top of it.**

Already decided: full paths are fine on Read; the stack lands as one release; params and results are objects.

## Branches

The host API comes first and changes only the desktop: the window moves onto the registry over its Channel. Phones keep the released protocol 1 until the phone PRs land. Each `host-*` branch is a phase with one commit per task, stacked on the one before, like the phone phases.

| Branch | Tasks | What |
|---|---|---|
| `host-0`, on `master` | 206, 208, 213 | The registry, the generated types, the router and caller, the envelope types, the window transport over one Channel, the compatibility rules and fixture tests. One group (`projects`) moves first to prove the whole path. |
| `host-1` | 209, 211, 210 (in part) | Thread items and events, the `thread` topic in the window, thread and project rows, the host-owned project list, and the active list with pages of done threads. |
| `host-2` | 215, 216 | The composer: picks, options, models, queue, uploads, mentions, starting a thread, warm-up, prompts. Agents and ACP: backends, settings, catalog, session options. |
| `host-3` | 212, 217 | The board, review and diff through `CheckoutRef`, files (reading and editing), git. |
| `host-4` | 218, 219 | Actions, terminals (their output streams as a topic), usage and limits, preferences, drafts, sub-agents. The last `tauriApi` calls for shared things go. |
| `phase-0` … `phase-4`, rebased on `host-4` | 207, then each phone task | The WebSocket carries the same router (encryption, access per method, safe retries, `welcome.methods`). Each phone task's protocol methods are replaced by the shared ones, and its screens stay as they are. |

Task 214 (drawing long replies) is separate and can land at any point. Task 203 folds into 206 and 213. Tasks 191–193 come after, built once on the registry.

### host-0 as built

What turned out differently once in the code:

- **The TypeScript client is in `packages/core`** (`@ai-leash/core/host`, and `/host-local` for what only the desktop has). `packages/client`, from phase-0 on, has the live state on top of it; the client needs nothing but types, so core is where every app can have it.
- **`projects` came first in full**, not in part: list, add, open, rename, reorder, remove, icon, and the topic. The host's list is the folders the user added, then any other project with a thread. `projects.import` (`Local`) takes over the list each window kept up to 0.2, once.
- **`Project` is a new type** beside protocol 1's `RemoteProject`, which stays as it was released. `rootPath` is on it for every caller.
- **Its migration is v26** (`projects.list_position`), so the phone branches' v26 and v27 get new numbers when they're rebased, and their own copy of this one (v28) goes.
- **The ack is a command of its own**, `host_ack(page, taken)`: the window tells it by a timer, as `requestAnimationFrame` stops while the window is hidden, and the count covers every message since the page was loaded.
- **There's one pump per connection, not one per subscriber.** The queues are still each subscriber's own, so a slow topic holds up no other; one pump is what lets an answer go out after everything before it.
- **A follower that falls behind gets its state when it can take it**, not when it falls behind. A hidden window then costs the host nothing.
- **Nothing tells the host of a reload but the next page's first call.** Until that, the host sends to nobody twice at most, as nobody acks it.
- **The rule is checked against the generated TypeScript**, in Rust: the examples in `crates/protocol/fixtures/host-api/` are compared with the types ts-rs wrote, and read again without each optional key. There are no TypeScript readers to test: the client passes on what it gets, and `tsc` makes the views handle a missing field.
- **Moved commands can't come back.** A test lists every command there still is, by the phase that moves it (`apps/desktop/src-tauri/src/command_list.rs`), and Biome lets only `tauriApi.ts` and `hostTransport.ts` call `invoke`. Each phase takes its commands off the list. CI now also runs the tests of `packages/core` and the desktop, which it didn't.
- **`projects.icon` is its own method for now.** It was to fold into reading a file's bytes in `host-3`, and stayed (see there).

Not before the merge: `cancel`, and a check that compares against the released schema.

### host-1 as built

**Thread events (Task 209).** What turned out differently once in the code:

- **What clients are told is read from what was saved.** One place (`thread/live.rs`) turns a saved row into items, with the same function a snapshot and a page of older items use (`thread/transcript.rs`). So history and live can't differ, and there's no list of events to keep in step with the rows. Tests drive a native and an ACP turn and check that a follower ends up with what a new one reads.
- **The client-made id is `clientId`**, not `messageId`, which is the row's number in an `ItemId`. It's saved with the message, so its entry keeps its key after a reload.
- **A tool item has `subAgents`, a list**, as one call can start several. What's saved with a sub-agent is the item of the call that started it, not the agent's call id, which older threads and the native agent don't always have. An external agent calls `spawn_sub_agent` over the bridge, which isn't told of the call, so there the host links them when the call's result comes, which names them (`link_spawned`).
- **A result says which item it answers**, which is saved too. Matching by order went wrong when calls ran at once.
- **`ThreadInfo` gained `errors` and `isAutonomous`** (a turn nobody asked for, which the composer doesn't wait for). `errors` has all that went wrong and isn't over, each as `{ id, message, isNotice? }`. The id is another each time, so the same error twice is two, and a list loses none when a client is told of several at once. An error is over once a turn starts. A notice (a model that couldn't be set) stays for the turn that ran without it.
- **`ThreadInfo` can be cut too** (`isCut`), as its system prompt and errors have no bound. For a phone the items take at most half a message, and the plans and the info each an eighth.
- **`lastTurn` has an `id`,** as a turn can start and end within a second, and before a client hears of either.
- **A page of older items can be older than the events before it.** The answer goes out after what was told, but may have been read before that. So a client keeps what it's told of the page's items while it waits, and puts that on top (`missed` in `threadState.ts`). If the thread is told in full in the meantime, it asks for the page again.
- **The snapshot has `plans`**: the ones that still hold from before its items, as the to-do list and the Plan tab would otherwise miss a plan that's pages back.
- **The host times turns.** The turn's time and report are on the message that opened it, which replaces the window's clock and `set_message_duration`.
- **A flag that's off isn't sent, nor a count of none** (`isAuto` on the model that replied, `isAutoResuming` on a usage limit, `compactions`), so each may still go away.
- **A file's `path` and `originalPath` go to every client**, as other full paths do.
- **Old rows load through `serde(alias)`** on the shared types. A second set of stored structs would have been the same fields again.
- **Demo scenes keep a script of their own** (version 2), which a small host in the demo player turns into real thread events. The scenes stay writable by hand, and the shared reducer plays them. The old and new transcripts were compared state by state for all ten scenes; a snapshot of each scene's end is kept as a test.
- **Its migration is v27**, and so also needs the phone branches' v27 and v28 to move. A database a phone branch has already taken to v27 or later would skip it.
- `replay.ts`, `keepsLateHistory`, `onMissed` and `onReplaced` exist on the phone branches only. They go when those are rebased.

**Thread and project rows, and the list (Task 211).** The topic `threads`, and the methods `threads.list`, `find`, `sub_agents`, `create`, `open_side`, `pick`, `last_pick`, `rename`, `set_done` and `delete`, `composer.mentionable_threads` and `starting_context`, and `threads.import_picks` and `window.show_checkout` (`Local`). 18 commands and five events are gone.

- **`Thread` and `ThreadStatus` are new types** beside protocol 1's `RemoteThread`, which stays as it was released, as with `Project`. What the phone has as `null` is absent.
- **`mainThreadId`, not `isSide`:** it says whose side thread it is too, which is what opens one in its place. `SideThread` is a `Thread` with it.
- **`ThreadPick`, not `Pick`,** which in TypeScript is a type of its own.
- **Not on the row yet:** `branch`, which came with `host-3`, and `waitingFor`, which came with `host-2`. No `projectName` at all: the client has the projects.
- **`threads.list` pages through the done threads, latest first, then by id.** The topic's state is the same shape: all that aren't done, and the first page. A page is 100, as a thread's page is. The phone's `limit`, `query` and `withoutTasks` can be added when it moves. The count of done threads comes apart from the pages (`DoneCount`), with how many are tasks', for a list that hides those.
- **`threads.list` takes a `filter`** (`ThreadFilter`: `status`, `isDone`, `projectId`), each key narrowing it further. It's part of the query, so pages stay full and cursors stay right. A thread's state isn't saved, so the query is given the ids that are in one. The topic and the done count aren't filtered.
- **An answer with threads can be older than the events before it,** as a page of a thread's items can. What the host told of a thread since a client asked wins, also that it's gone (`withAnswer` in `threadList.ts`). If the list was told in full in the meantime, the client asks again.
- **`threads.find` took the place of four lookups** (a thread, a sub-agent, each by id or by the start of one).
- **`threads.create` makes the row, with its checkout and pick,** where `set_thread_root` and the first message each did a part. The window lists it at once and waits for the answer before the first message. What's refused leaves nothing behind, on the host or in the window. A worktree has to be one of the project's. (`threads.start` since `host-2`.)
- **`threads.last_pick`** has what the thread used last in a project has picked, also one that's done and not loaded, for a new thread to start with. It's gone since `host-2`, where the host picks. **`threads.import_picks`** (`Local`) takes what windows kept of picks up to 0.2, in one go, before they drop it.
- **The host's row is the only copy of a pick.** A window adds only what it's still saving. Picking another agent clears what went with the one before, and only what's new is sent, so two clients can pick different things at once. When an agent changes its own mode, the host saves it; the window did before.
- **Clearing or deleting a thread tells of all that goes with it** (sub-agents, background terminals), so no client works that out for itself. `finish_task` and `threads.set_done` no longer need the window to reopen the thread.
- **The window reacts to the host, not to its own clicks:** deleting or removing here takes the same way as when another client does it (`store/hostChanges.ts`). An open thread that's gone leaves a new one, a project that's gone leaves none open, and a thread that moved takes the window along.
- **The nav panel, the palette and mentions go by project id.** A project the list doesn't have can't occur any more, since the host's list has every project with a thread.
- **A thread whose worktree is gone opens in the main checkout.**
- **Phones hear a title an agent picked at once.** Before, that waited for the next change. Their messages are the same.
- **Dropped:** upgrading titles from before 0.2 that held the whole first message.

**`state.project_root` is gone.** What's left of the single-client globals is `view_root` and its one file watcher: what the window shows, for files and terminals without a thread. `window.show_checkout` sets it. It went in `host-3`, where files and terminals take a `CheckoutRef`, with a watcher per checkout that someone follows.

**Conventions (Task 210)** are applied to all of these groups in the two tasks above, not in a commit of their own: times in seconds, one `cursor` and `nextCursor`, one `Empty`, absent instead of `null`, `confirmedTaskId`, and `projectId` that's always an id.

Left for the next phases:

- **`host-3`:** `finish_task` should answer with the `FinishConfirmation` that `threads.set_done` has; `open_project_thread`; `view_root`.
- **`host-4`:** sub-agents and background terminals as topics. `threads.sub_agents` is still asked for again on `sub_agent://lifecycle`.

### host-2 as built

**The composer (Task 215).** The topics `composer`, `prompts` and `agents`; the methods `threads.start`, `send`, `stop`, `retry`, `run_command`, `clear`, `compact` and `connect`, `queue.edit`, `remove`, `move` and `send_now`, `composer.mentionable_files`, `uploads.*`, `prompts.answer_permission` and `answer_question`, `agents.refresh_models` and `agents.sees_images`. `threads.create` became `threads.start`. 25 commands and the events `thread://queue`, `acp://session-options`, `acp://catalog-updated`, `permission://*` and `elicitation://*` are gone.

- **The host decides who answers** (`thread/selection.rs`), for every turn and for what the message box shows: what's picked, then the defaults of that kind of thread, then the model last used on the agent, then the first it lists. The window worked that out before, and the phone's host code did a second time. So `threads.send` takes no agent or model, and a client that knows nothing of settings sends as well as the window does. The first message saves the agent, model, effort and mode it went with. A permission level nobody picked isn't saved, and follows Settings.
- **A new thread's picks are the host's too,** so `threads.last_pick` is gone again: where Settings names no agent, `selection.rs` goes by the project's last thread that has one picked, done or not, but not the board. A window saves a pick that's still on its way before it opens a new thread.
- **`threads.pick` does what four commands did.** The host saves the pick, tells the running agent, and enforces the right permission level (`enforce_level`): Ask first while the agent has modes of its own, else the picked one. That's `set_permission_mode`, which no client needs to think of any more.
- **There's one way to send.** `threads.send` goes through the queue, and the host decides whether it goes now or waits. A client's idea of whether a turn runs can be out of date. The client's id for the message is saved on the queued row too (migration v28), so a retry is one message wherever the first one got to. A message sent while a stopped turn is ending goes at that turn's end, before what the stop holds back.
- **Retry, compact, clear and `!commands` claim the thread** in the same gate, so nothing is sent while one runs. Before, only the window's buttons prevented that.
- **`threads.start` works as a whole or not at all,** with its new worktree too. Asked again with the same id, it answers with the thread there is and sends nothing again. `command` starts a thread with a `!command` for clients that want one call; the window starts it empty and then runs it, as it wants to show that it runs.
- **The queue comes with `composer`,** not as a topic of its own: whoever shows one shows the other.
- **`composer` has a new thread's box too,** by project and the picks so far, so options come from the same place before and after the first message.
- **`isLoading` is only for the first time** an agent's models or session are asked for. A quiet refresh doesn't blink every client's picker.
- **`commands` is left out until the agent says what it has,** which it does once it runs. `threads.connect` starts it, which the window does when a thread is opened.
- **`agents` has what can be picked, and nothing of how an agent is set up:** no launch command, address or key. It covers `list_backend_models`, `model_supports_vision` and `get_acp_agent_catalog`, which were planned with Task 216, as the picker can't move without them. What the app's own agent can use is asked of its server in the background, so a slow server holds nothing up.
- **Every paired phone may answer prompts:** `prompts.answer_permission` and `answer_question` need Read, as they did in protocol 1. So Read means "looks, and answers what an agent asks".
- **A native agent's efforts are in `composer` too,** the same `low`, `medium` and `high` as in `agents`. `ComposerOptions.effort` is left out only for an agent program that has none or hasn't said yet.
- **A level somebody picked is always saved,** Ask first too, also by the board for a task's thread. Only one nobody picked follows Settings. A hidden handoff thread is pinned to Ask first.
- **A running agent is given the picks with every message,** not only when it starts: a thread can come back to an agent that still runs, with other picks. What's so already isn't set again. A queued message takes the thread's mode as it is when it goes, not the one it was queued with, so that it can't bring back a looser one.
- **Prompts are kept in one list** (`prompts.rs`), which the topic, a thread's `waitingFor` and the phones read. The window had it by thread, so a second question of the same thread hid the first; now each has its place. The two requests are as they were released.
- **`uploads.*` takes pieces in base64,** and one that comes twice is fine. The window's raw bytes stay a Tauri command, as nothing is gained by sending them another way. A client that goes away leaves its unfinished uploads to the clean-up at startup; dropping them when its connection ends comes with the connections (`phase-*`).
- **What the user wrote is never lost.** If a thread can't start or a message is refused, the text and attachments are back in the message box, before what was typed since. `threads.start` does it as a whole, so the window has one way back (`startDraft`), where it had `promoteDraft` and `returnToDraft`.
- **An agent that ends before it took the message** leaves the message in the thread with the error, and the thread free for the next one. What's queued behind it waits for the user, as after any send that failed: on an agent that can't start it would only fail message by message. `Backend::send` now resolves when the turn is over for external agents too, or when none can come any more.
- **Messages sent during a turn nobody asked for** show in the queue until it ends. Before, they waited out of sight.

**Agents and ACP settings (Task 216).** The topic `agent_settings`, and the methods `agents.save`, `delete`, `set_default`, `import`, `find_programs`, `check_installed` and `check_connection`. The last eight `host-2` commands and `backends://changed` are gone.

- **How an agent is set up stays with the computer's own window.** The topic, `save`, `delete`, `import` and `find_programs` are `Local`, so a phone hears `unknown_method`. The key itself was never the only secret: a launch command or an address can hold one too, and whoever writes a launch command can run any program. Hiding parts from a phone would have left it a form it can't save. A phone has the topic `agents` instead.
- **What names no secret is open:** `check_connection` and `check_installed` need Read, `set_default` Read & write.
- **A key only goes in.** `AgentConfig` says `hasApiKey`; the key is a parameter of `agents.save` beside it, and leaving it out keeps the saved one. So no shape that's told can carry a key, for the window either.
- **`AgentConfig` is apart from what's saved** (`BackendConfig` in `backends.json`, which stays as it is). It's flat and told apart by `kind`: `acp`, `ollama` or `openai_compatible`.
- **The host says how a built-in agent can run** (`builtin`: AI Leash's adapter, or the vendor's own server), and which agent is the default when the chosen one isn't installed. The window had copies of both.
- **The host clears what was picked for the default agent before,** for the kinds of thread that follow it. The window did that when it set another default. Now it also happens when the default is turned off or deleted. As preferences aren't a topic before `host-4`, the window reads them again after such a change.
- **The views' types come through `@ai-leash/core/types`** (`types/agents.ts`), as `packages/ui` draws the settings but may not import `/host-local`.

Left for the next phases:

- **`host-4`:** preferences as a topic, which ends `readPreferencesAgain` in `data/agentSettings.ts`. Quota and usage limits (`get_quota_snapshots`, `clear_rate_limit` and the rest) are still commands, in `commands/acp.rs`.

### host-3 as built

**The board (Task 212).** The topics `board` and `boards`; the methods `board.task`, `create_task`, `update_task`, `delete_task`, `start_task`, `finish_task`, `create_epic`, `update_epic`, `delete_epic`, `update` and `open_thread`. 13 commands and `board://changed` are gone. Reading needs Read, everything else Read & write.

- **The topics carry what `get_board` and `list_board_summaries` read,** so there's no method for either. Each event has the whole board, or every project's counts: `board://changed` only named the project, and every window read its board again.
- **There's one `BoardTask`.** A board leaves out its `description` and `pick`, and `board.task` has them. The window asks for that when a task is opened, and again when its board changes.
- **It's `pick`, not `agent`.** What's picked for a task is the `ThreadPick` that a thread and `threads.start` have, instead of a shape of its own with other names for the same things.
- **The array is the order.** `position` stays in the database.
- **`board.update_task` moves a task too,** by `status` and `beforeTaskId` (`null`: the column's end), so a card dropped in another epic's lane is one change and not two. All of it happens or nothing. It refuses Done, which only `board.finish_task` does.
- **A confirmation names its task.** `finish_task` answers as `threads.set_done` does (`SetDoneResult`), and goes ahead only with the `confirmedTaskId` it was given. It was `force`, which agreed to whatever there was to lose. A task that's done already answers `changed`.
- **`finish_task` takes the epic too** (`epicId`, `null` for none), for a card that's dropped in Done in another epic's lane. It only gets it once it's finished, not when the user doesn't agree to what's lost. An epic or a place that isn't there is refused before the worktree is removed.
- **`null` clears a description,** of a task and of an epic, as in every other patch.
- **A phone gets as many tasks as go in one message** (half of one, as all its answers): the open ones first, those in progress and in review before those that wait, then the latest done ones. `Board.isCut` says that open ones are missing; `boards` has the counts.
- **The host says whether tasks share the project's folder** (`isSharedCheckout`). The window took a project without a branch for one without git, which was wrong while its `HEAD` is detached.
- **`set_parallel_main_checkout_tasks` became `board.update`,** for the settings a board may get later. A colour that isn't `#rrggbb` is refused for everyone, not only for agents.
- **Deleting a task tells of its thread,** which kept the number of a task that was gone until the next change.
- **Starting a task still works out its agent by itself** (`board/lifecycle.rs`: the start's pick, the task's, then Settings), as a task's size sets the effort there. A phone can offer the same choices from `agents`; its own `board.options` isn't needed.

**Review, files and git (Task 217).** The topics `checkout` and `review_comments`; the methods `files.list`, `search`, `changes`, `text`, `bytes`, `write`, `create`, `create_folder`, `rename`, `move` and `delete`, `review.files`, `file`, `add_comment`, `edit_comment`, `delete_comments` and `import_comments` (`Local`), `git.branches`, `worktrees`, `switch`, `create_worktree`, `delete_worktree` and `delete_branch`. All `host-3` commands and the events `fs://changed`, `git://status_changed` and `git://branch_changed` are gone, and so is `window.show_checkout`.

- **`view_root` is gone, and with it the last single-client global.** Whoever shows a checkout follows its `checkout` topic, and its files are watched for as long as somebody does: one watcher per folder, however many follow (`watch.rs`). So two clients can show different checkouts. The home folder isn't watched, as before.
- **A `worktreePath` has to be one git lists for that project, or one that a thread of the project runs in** (git forgets a pruned one). Anything else is refused, so a client can't name just any folder, and one without `projectId` is `invalid_params`. `CheckoutRef` with nothing in it is the home folder, where a thread without a project runs. Phones get nothing of that one (`not_allowed`), nor the comments of a thread there.
- **Reading needs Read, whatever changes something Read & write.** With Read only, a phone sees the names of files that git ignores, but not what's in them: `not_allowed`, also through `review.file`, and a comment on one comes without its lines. Outside a repository nothing is ignored, so there it reads every file.
- **Only a phone's answers have a size limit** (`host/paging.rs`: half a message). The window gets everything in one page, so it reads as fast as before.
- **`files.text` goes by `page` or `line`, not by a cursor,** as a viewer opens a file at a line. Its pages are the exact text, line ends included, so an editor can put them together and save them. `version` says when a page read before is out of date. The host keeps where a followed checkout's pages begin, so a later page doesn't take reading the whole file.
- **`files.write` can take the `version` the text was made from,** and answers `written` with the new one, or `changed` with the one that's there instead (without one: the file is gone), having written nothing. Without `version` it writes over whatever is there.
- **`files.search` says when there are more** (`isCut`): it stops at 200, and at a message for a phone.
- **`isBinary` became three names:** `cannotOpen` in lists (neither text, an image nor a PDF), `isNotText` in `files.text`, and `isBinary` for what git calls that in a diff.
- **A name that's taken is an answer, not an error** (`taken`, with the path of what's there). `confirmedPath` then says what the user agreed to replace. It was a `replace` flag.
- **`review.files` has no lines; `review.file` has one file's.** The window reads them when a file is opened in the Diff tab. The host keeps the last whole diff of a checkout that's followed, so asking with the `version` from the list doesn't run git again.
- **A worktree that's removed ends its followers' `checkout`** (`not_found`), by whatever path they named it, and a thread's goes on in the main checkout. One that's made there again is another.
- **The host keeps the review comments** (migration v29), and every client sees them. The topic has them all each time, with an `anchor`: where their lines are in the saved file now. The window kept them in `localStorage`; `review.import_comments` takes those over once.
- **A long comment is cut for a phone,** the lines it's on first (`isSnippetCut`), then what it says (`isCut`). A phone that got it cut can't edit it (`invalid_params`), as that would lose the rest.
- **There's no `review.send`.** `threads.send` takes `commentIds`, with what's said besides as its `text` (it may be empty), and the host writes the message from the whole comments it has. They're taken all together or not at all in the transaction that queues the message, so a review sent from two clients goes out once. A comment's id is kept after that, so `add_comment` asked again doesn't bring it back. There's no `review.comments` method either, as the topic has them.
- **`Thread.branch` is only its worktree's.** A thread in the main checkout has the project's (`Project.branch`), so switching there tells of one row and not of every thread. This took the place of `get_current_git_branch` and `watch_git_branch`. One watcher follows all the `HEAD`s, which are read from git's own files, without running git (`git_heads.rs`).
- **`Thread.worktreePath` is left out once the folder is gone,** so no client has to check. Its threads go on in the main checkout.
- **There's one `GitWorktree`,** and `git.create_worktree` always puts it beside the project's folder. A client doesn't choose a path.
- **`projects.icon` stays a method of its own.** The host decides which file is the icon, so there's no path for a client to ask `files.bytes` for.
- **Raw bytes for the window's image and PDF viewers stay a Tauri command** (`read_file_bytes`), as with uploads. It takes a `CheckoutRef` too, as do `terminal_spawn` and opening a file in another app.
- **The window names a checkout by project and worktree, not by thread,** as the host may still be starting the thread it's shown for.

Left for the next phases:

- **`host-4`:** terminals as a topic, and preferences, which have the watcher's exclude patterns.
- **`phase-*`:** the phone's own files, review, git and board messages give way to these.

### host-4 as built

**Actions and terminals (Task 218).** The topics `actions`, `terminal`, `background_terminals` and `sub_agents`; the methods `actions.create`, `update`, `delete`, `run` and `stop`, `terminals.start`, `write`, `resize`, `set_title`, `close` and `stop`, and two `Local` ones, `terminals.save_screen` and `terminals.keep`. 17 commands and the events `run://output`, `run://status`, `action://defs-changed`, `pty://…`, `bg-terminal://changed` and `sub_agent://lifecycle` are gone. Seeing needs Read, everything else Read & write.

- **One `terminal` topic for all three kinds** (a shell, an Action's run, an agent's background terminal), by the terminal's id. Typing and sizing go by it as well. The id of the process (`ptyId`) isn't told any more: a client had two ids for one thing.
- **`threads.sub_agents` is a topic now, not a method,** and so are the lists of Actions and background terminals. Each event has the whole list, as with boards.
- **Output is bytes in base64, with how many came before them.** So it may end within a character, a client writes each byte once whatever it gets twice, and it can tell when something is missing. What's joined, and what's kept for the `state`, is at most the 256 KB a run kept already.
- **A shell is kept like a run,** so a window that's loaded anew goes on with it. Before, the reload started another shell and left the first running unseen. `terminals.start` with the id of one that runs only sizes it, and says so (`isResumed`). Each start has a `runId` of its own, by which a client sees that it's another shell: two can start within a second.
- **`terminal_save_output` and `terminal_prune` stay, as the `Local` methods `terminals.save_screen` and `terminals.keep`.** The plan was to drop them, as the host keeps the output. But what's shown after a restart has to be the screen as the window drew it: raw output replayed at another size puts a prompt theme's redraws in the wrong place, and its erases wipe the lines above. The snapshot also goes back as far as the scrollback setting. Which of those can come back, only the window knows, by its tabs. Phones get the snapshot too (`TerminalState.earlier`), cut to its last lines when it's too long for a message.
- **A window that's loaded anew doesn't save less than there was.** What it can show again is the last 256 KB, and the snapshot may go back much further, so it says what's new since (`rest`) and the host puts that below the snapshot from before.
- **What a process asked its terminal is answered only as it asks,** not when it's shown again from the start: the answer reached it as typing.
- **`terminals.close` does what `terminal_close` and `terminal_kill` did,** and deleting a thread ends its shells on the host, whichever client deletes it. Either waits for a shell that's being started, and one that's started for a deleted thread is refused (`not_found`), so none goes on unseen. A shell that's started before its thread is made gets it with the next `terminals.start`. `terminals.stop` is for what an agent runs: that stays listed, and the agent is told who stopped it.
- **A client waits for the answer before it types on.** Requests run side by side, so two on their way together could swap letters. `lib/terminalClient.ts` sends what's typed meanwhile in one go.
- **`actions.update` changes only what it's given,** and a blank name or command is refused for every client. An Action goes by its id alone; only agents may use its name.
- **Changes to a checkout's Actions wait for each other,** as clients and agents make them side by side, and each writes the whole file. One that can't be read isn't saved over (`failed`, with the reason).
- **Actions are told again when their file is edited,** by the watcher the `checkout` topic uses. They end with a worktree that's removed, as `checkout` does.
- **What runs in a worktree is stopped before that's removed:** its Actions, shells and what agents left running, on `git.delete_worktree` and when a task is finished. A shell's terminal stays, as exited. Where git refuses to remove it because of uncommitted changes, all goes on.
- **`BackgroundTerminal` has no `origin`.** Nothing showed whether AI Leash's tool or the agent's own protocol started it.
- **The phones' server hears of sub-agents and background terminals by a call,** as of everything else, so `PhoneSink` and `FanOut` are gone. What a released phone is sent is the same.
- **Phones get no Actions of the home folder** (`not_allowed`), as with files. A shell there is allowed with Read & write: that's where a thread without a project runs, and a shell reaches any folder anyway.

**Usage, preferences, drafts and the rest (Task 219).** The topics `usage`, `preferences`, `draft` and `opened_files`, and the `Local` ones `device_preferences`, `connectivity` and `agent_messages`; the methods `usage.of_thread`, `report`, `resume_at_reset`, `resume_now`, `dismiss_limit` and `forget_limit`, `preferences.update` and `drafts.save`, and the `Local` ones `device_preferences.update`, `connectivity.update`, `answer_request` and `revoke_phone`, and `window.set_visible_threads`. 15 commands and the last events of the backend (`usage://…`, `remote://changed`, `agent://open_file`, `acp://debug`) are gone, and with them `EventSink`: whatever a client hears now comes by a topic.

- **Quota resets are in epoch seconds.** Agents write them as text; the host reads that once. Snapshots saved before are upgraded when they're read. `usage` tells a new quota, and which thread `spent` something, so that whoever adds threads up reads again.
- **`usage.report` has a row per turn, in pages,** not sums: the periods are whole hours and days where the user is, which the host doesn't know of a phone.
- **Resuming needs a limit that's pending** (`not_found` otherwise). Dismissing or forgetting one that's gone is fine: that's what was asked for.
- **The preferences are in two files.** `preferences.json` is the computer's and keeps its keys; `device-preferences.json` is the window's, copied out of the first one once. Which preference is whose follows from what it's about: threads and their agents, or how a screen looks and behaves. The Browser tab's allowed sites are the window's, so that no phone can let a site in.
- **What each kind of thread starts with is a `ThreadPick`** (`sideThreads`, `projectThreads`, `taskThreads`) instead of 15 fields. A change is a patch, where `null` clears. Another agent alone clears the model, effort and mode of the one before, as in `threads.pick`. With another default agent the host tells the preferences again, which ended `readPreferencesAgain`.
- **The editor's command is kept as it's typed,** spaces and all, as each key saves it; only a blank one is none. It's trimmed where it's run. The field shows what's typed until it loses focus, whatever the host makes of it.
- **`sends` is among the preferences to be seen, not changed:** what phones are sent is chosen on the computer (`connectivity.update`, `Local`). A phone can say why it hears nothing.
- **A pattern that's no glob is `invalid_params`,** with the pattern in the message, and none of the change is saved.
- **The window's own preferences are changed by field** (`changes`, any part of `DevicePreferences`), as they may change with each build. A value of the wrong type refuses the whole change.
- **A draft is the client's first and the host's after.** `packages/core/src/host/drafts.ts` shows and stores what's typed at once, and saves it when typing pauses. The one written last (`updatedAtMs`) wins; a time ahead of the computer's clock counts as now. Drafts are in their own table (migration v30), and their files count as used.
- **The next new thread's draft is its project's.** The window had one for all of them. It goes along when another project is picked on the new-thread screen. What the window kept is handed over once.
- **A phone gets the beginning of a draft that's too long for a message** (`isCut`), and can't write over the rest.
- **`draft` needs Read & write,** also to see: it's what somebody is still writing, and who can't send has no message box.
- **`opened_files` and `agent_messages` have an empty state.** Both only say what happens from now on. The host gathers no agent messages while nobody follows. Each message counts as one of the 256 events a follower may be behind, so a window that can't take them misses some.
- **Preferences from before they moved to the backend aren't read from `localStorage` any more.** That import was for builds from before 23 September 2026. The others (projects, picks, agents, comments, drafts) stay.

What's left as Tauri commands (`command_list.rs` holds the list, and that `tauriApi.ts` calls just these): the four of the host API's own transport, the Browser tab (12), updates, fonts, the crash log (3), and what hands files to other programs or takes raw bytes (12).

### What phones get

Every method and topic that isn't `Local`: 93 methods and 18 topics. **Read** sees all of it but drafts, and answers prompts. **Read & write** is for the rest. Phones without either level hear that nothing of the kind exists.

| Group | Topics | With Read | With Read & write |
|---|---|---|---|
| Projects | `projects` | `projects.list`, `icon` | `projects.add`, `open`, `rename`, `reorder`, `remove` |
| Threads | `threads`, `thread`, `sub_agents` | `threads.list`, `find`, `page` | `threads.start`, `open_side`, `pick`, `rename`, `set_done`, `delete`, `send`, `stop`, `retry`, `run_command`, `clear`, `compact`, `connect` |
| Message box | `composer`; `draft` (Read & write) | `composer.mentionable_threads`, `mentionable_files`, `starting_context` | `queue.edit`, `remove`, `move`, `send_now`; `uploads.start`, `piece`, `finish`, `discard`; `drafts.save` |
| Prompts | `prompts` | `prompts.answer_permission`, `answer_question` | |
| Agents | `agents` | `agents.refresh_models`, `sees_images`, `check_connection`, `check`, `check_installed` | `agents.set_default` |
| Boards | `board`, `boards` | `board.task` | `board.create_task`, `update_task`, `delete_task`, `start_task`, `finish_task`, `create_epic`, `update_epic`, `delete_epic`, `update`, `open_thread` |
| Files | `checkout`, `opened_files` | `files.list`, `search`, `changes`, `text`, `bytes` | `files.write`, `create`, `create_folder`, `rename`, `move`, `delete` |
| Review | `review_comments` | `review.files`, `file` | `review.add_comment`, `edit_comment`, `delete_comments` |
| Git | | `git.branches`, `worktrees` | `git.switch`, `create_worktree`, `delete_worktree`, `delete_branch` |
| Actions | `actions` | | `actions.create`, `update`, `delete`, `run`, `stop` |
| Terminals | `terminal`, `background_terminals` | | `terminals.start`, `write`, `resize`, `set_title`, `close`, `stop` |
| Usage | `usage` | `usage.of_thread`, `report` | `usage.resume_at_reset`, `resume_now`, `dismiss_limit`, `forget_limit` |
| Preferences | `preferences` | | `preferences.update` |

Only the computer's own window has: agent settings (they can hold secrets and run programs), who may connect and what phones are sent, the window's preferences, the threads on its screen, what agent programs say (debug mode), the screens of its terminals, and the imports of what older windows kept.

### phase-0 as built

**The WebSocket (Task 207).** A phone has a `Connection` of its own (`host/connection.rs`), like the window's page, so it's the same router, the same pump and the same queue per topic. What differs:

- **`welcome.methods` and `welcome.topics` come from the registry,** whatever the phone may do. Every connection is encrypted. The released phones can't encrypt: they hear `refused` with `phone_too_old`, which they show as an update to install, and nothing else.
- **"Taken" means written to the socket.** The phone sends no acks: one that can't keep up stops reading, and then the write waits. After 20 seconds it counts as gone.
- **A repeated id is remembered per phone** (`host/asked.rs`), for `ReadWrite` methods, until 5 minutes after the answer: as long as Amazon SQS takes a message with the same id for the same one. A refusal isn't remembered. What only needs Read is done again, and `prompts.answer_*` then says `not_found`, as for any prompt that's settled.
- **No message to it is longer than one may be.** Events that don't fit go in several, and a running call's output is cut as the texts of a long item are.
- **No limits of its own:** none on the time a request takes, nor on how many run or are followed. The phone channel before it had 60 seconds and 100.

**Access (Task 178).** `Read` or `Read & write` for each phone, in Settings > Connectivity (`connectivity.set_phone_access`, `Local`), which is the `access` of its `Caller::Phone`.

- **Its migration is v32** (`paired_phones.access`). Migration 34 forgets every phone paired before connections were always encrypted, as their tokens went over the network for anyone to read: each asks again. Every phone starts on `Read`.
- **It's looked up before each of a phone's messages,** so nothing gets by once the user took it back. What the phone follows starts over, as some of it depends on the level (a comment on a file that git ignores).
- **The phone hears its level in `welcome.access` and in a message of its own, `access`,** It's not a topic: a screen has it as soon as it's connected, along with `methods` and `topics`.
- **A connection whose phone isn't in the list any more ends.**

**The phone's client.** `apps/mobile/src/link/hostTransport.ts` is a `Transport` for one computer, under the same `createHostClient` as the window's.

- **`packages/client` has the open threads** (`createThreadStreams(host)` and its hooks), moved there from the desktop's `data/threadStreams.ts`. Both apps follow the topic `thread` with it, so there's no `readTranscript` or `replay` on the phone.
- **A request waits as long as the computer takes** while there's a connection, as in the window. Without one it waits 60 seconds for the next, the MCP SDK's default for a request, and is asked again by its id if it's then less than 4 minutes old, a minute less than the computer surely remembers it.
- **Two codes are the transport's own**: `not_connected` (it wasn't sent) and `no_answer` (it was, and may have been done). A method or topic the computer hasn't got is `unknown_method` or `unknown_topic`, without asking.
- **A subscription has a new id on each connection** and each time the page is shown, so nothing still under way is taken for the new one's.
- **No screen uses it yet, and the demo has nothing of the host API.** Phase-1's thread screen is the first to need both.

### phase-1 as built

**Reading a thread (Task 182).** The topics `threads`, `projects`, `thread` and `sub_agents`, and `threads.page`, in place of the phone's own `threads.history`, `threads.status`, `threads.related` and topic per thread. Its translation of a transcript is gone, on both sides.

- **`packages/client/topics` keeps what a computer tells of a topic** (`createTopicStore`, `useTopic`): the phone's `data/followed.ts`, as it has no React Query. What's kept of a topic is what core makes of it (`knownThreads`), as on the desktop.
- **The phone's views take the host's own `Thread` and `SubAgent`.** Protocol 1's threads are made into them (`pushedLists` in core/remote), for the takeover, and for the list until a computer has told of its topics or when it's too old to.
- **Side threads come from the list** (`mainThreadId`). Protocol 1 never told of them.
- **What waits for the user still comes from protocol 1's `prompt`,** so the switch for it (Settings > Connectivity) counts in a thread as well. The answer is `prompts.answer_*`, and `not_found` means that it's done.
- **The demo has a host API of its own, in the page** (`apps/mobile/src/link/demoHost.ts`), a `Transport` like the others. What its agents do is a script, played by the same code as the web demo's (`scriptEvents` in core/demo).
- **Images are only named,** as before: `UiHost.assetUrl` is null on the phone. `files.bytes` could bring them.

**Writing in a thread (Task 183).** The topics `composer`, `agents` and `draft`; `threads.send`, `stop`, `retry`, `run_command`, `clear`, `compact`, `connect` and `pick`, `queue.*`, `uploads.*`, `composer.mentionable_*`, `agents.refresh_models` and `drafts.save`, in place of the phone's own `compose.*`. Nothing new in the host API.

- **A phone's unfinished uploads go when it has no connection any more** (`uploads::drop_unfinished`). Not when it's still there over another one, as after a short loss: then it goes on where it was. Else a piece is answered with `not_found`, and `uploadFile` sends the file from the start. The sweep at startup stays, for what's left after a crash.
- **`packages/client/compose` is what a message box needs of a host.** The desktop has its drafts from there, and whether the user waits for a turn (`useUserTurn`). What's being typed (`mentionQueryAt`, `shellCommandIn` and the like) is in core/text, for both.
- **A draft is the host's,** so the phone keeps only a copy of its own, as the window does. The old phone's drafts stayed on the phone.

**Starting a thread (Task 184).** `threads.start`, the topic `composer` with a `projectId` and `pick`, `git.worktrees`, `git.branches`, `files.changes` (for how many files aren't committed) and `composer.starting_context`, in place of the phone's own `new_thread.*`. Nothing new in the host API.

- **What's written is the project's draft,** which the window shows too. The old phone had one new thread per computer: now each project has its own, and picking another project takes the text along unless there's a draft there, as in the window.
- **What's picked stays on the phone** (`newThreadSettings.ts`), with the id the thread was sent as until the answer is there.
- **The hints and branch names are in `@ai-leash/core/new-thread`,** for both apps, and `everyPage` in core/host.

**What's done to a thread (Task 185).** `threads.rename`, `set_done`, `open_side`, `delete`, `clear` and `compact`, in place of the phone's own `thread_actions.*`, and the topic `threads` with `threads.list` and `find` in place of its `threads.done` and `done_threads`.

- **New: `threads.search`** (`Read`, `crates/core/src/thread/search.rs`): every thread, done or not, whose title, project or task has the words, by the matching the rest of the app has. The phone asks it for the done threads that aren't loaded and ranks what comes with the ones it has. The window can use it too. It takes the same `filter` as `threads.list`.
- **A name the user gives stays** (`threads.is_renamed`, migration 33), from the window as from a phone. Clearing the thread gives the name back to the agent.
- **`createThreadLoader` in `packages/client/topics`** is for both apps: the pages of done threads, one that's looked up, and what a search finds.
- **A side thread is listed as soon as it's opened,** so the phone's screen for one that isn't there yet is gone.

**Usage limits (Task 186).** `usage.resume_at_reset`, `resume_now`, `dismiss_limit` and `forget_limit`, and the topic `usage` in place of the phone's own `usage.quota`, so what's used is up to date while one looks. Nothing new in the host API.

- **Resuming starts the thread's agent first,** whoever asks (`go_on` in `acp/rate_limit.rs`). A resume waits for a connection, and only the window made one, by opening the thread.

**Taking a photo (Task 198).** Native, as it was: the plugin's `take_photo`, `read_photo` and `discard_photo`. The photo goes to the computer by `uploads.*`, like any other file. The host stack turns photos upright already. Nothing new in the host API.

### phase-2 as built

**The board (Task 187).** The topic `board` and every `board.*` method but `update`, in place of the phone's own `board.*` messages and its `board:<project id>` topic.

- **New: `composer` can be asked for a task** (`ComposerParams.task`, a `TaskTarget` of the task's `size` and saved `pick`): who would work on it, were it started with `ComposerParams.pick` (`board.start_task`). Phones can't read the Settings that comes from, and the window now asks the same way instead of working it out from `agent_settings`. It and starting a task share the rule (`lifecycle::select`).
- **`packages/client` has `moveTask`** (`board/`), and the `BOARD` and `BOARDS` topic readers, which the window uses too.
- **The phone doesn't follow `boards`:** no screen of it shows the counts.
- **A start's picks go on top of what's set for the task,** as in the window. So the phone offers "Use the Settings defaults" on a card's Start only when nothing is set for the task.
- **What's written of a new task stays on the phone** (`newTaskDraft.ts`): the host's drafts are a message box's.

### phase-3 as built

**Diff and comments (Task 188).** `review.files`, `review.file`, `review.add_comment`, `edit_comment` and `delete_comments`, `threads.send` with `commentIds`, and the topics `review_comments` and `checkout`, in place of the phone's own `review.*` messages. Nothing new in the host API.

- **`packages/client` has `readReviewFiles` and `readReviewLines`** (`review/`), which the window uses too, and the `CHECKOUT` and `REVIEW_COMMENTS` topic readers.
- **The diff is read again as the `checkout` topic tells of changes,** so there's no need to wait for a turn to end.

**Files (Task 189).** `files.list`, `files.search`, `files.changes`, `files.text` and `files.bytes` in place of the phone's own file messages. Nothing new in the host API.

- **`packages/client` has `readFolder`, `readChanges` and `readFileBytes`** (`files/`); the window uses the first two.
- **`files.bytes` says the file's `version`,** so a phone that has it asks no further when the checkout changes.
- **A file git ignores is refused with `not_allowed`** to a read-only phone, which the file's screen says as such.
- **What kind a file is and where a link leads** are in `@ai-leash/core/workspace` (`fileKinds`, `fileLinks`), for both apps.

**Git (Task 190).** `git.branches`, `git.worktrees`, `git.switch`, `git.create_worktree`, `git.delete_worktree` and `git.delete_branch` in place of the phone's own git messages and its `HostApi` group. Nothing new in the host API.

- **The lists are read again as the `checkout` topic tells of changes,** so a branch switched on the computer shows.
- **What git refuses is `failed` with its words,** which is what offers **Force delete**; anything else is an error like any other.
- **The window keeps its own `git.*` calls** (`data/git.ts`); the pickers share `reasonOf` (`primitives/useAsyncAction`).


### phase-4 as built

**The redesign (Task 200).** Screens only, over the shared views; nothing new in the host API.

- **What the redesign added to the phone's protocol was already here:** a new agent session is `threads.connect`, whether a model takes images is `agents.sees_images`, and a lost session or hidden history are on the thread's topic (`sessionLost`, `isHistoryHidden`).
- **A thread's errors show one at a time** in the line above the message box.
- **A review being sent stays listed until the computer answers,** as it may tell of the comments as gone first.

**Preferences (Task 199).** The computer's half and the drafts were here already (`preferences`, `drafts.save`), so only the phone's own came over: `devicePreferences.ts`, and its section in the settings. Nothing new in the host API.

**Usage limits on Home (Task 201).** The row, its setting and `mainMeter`. Nothing new in the host API: the limits are the `usage` topic, which tells of a change, so the phone doesn't read them again itself. A meter's `isPrimary` was here already.

**Newer protocol (Task 202).** `ComputerLink.protocols` from the plugin and `olderApp` in core. No host method involved.

**The phone like the desktop (Task 204).** Its additions to the phone's protocol were dropped, as the host had all of them; nothing new in the host API, only `background_terminals` read by `packages/client` (`BACKGROUND_TERMINALS`).

- **A thread's branch is `Thread.branch`,** a project's picture `projects.icon`, removing one `projects.remove`, switching a picked worktree's branch `git.switch` with `CheckoutRef.worktreePath`, and stopping a terminal `terminals.stop`.
- **Feedback on a plan goes with `prompts.answer_permission`.** The notification service's message has no room for it, so it's only offered where the host method is.
- **A task's checkout path is its thread's `worktreePath`,** else the project's root.

**Settings by computer (Task 205).** Screens only; nothing new in the host API.

- **What a computer sends its phones is `sends` of the `preferences` topic,** which `packages/client` now reads (`PREFERENCES`).
- **Whose limits Home shows is kept per computer** (`limitAgents` in the phone's preferences). The one list kept before is dropped, so Home shows the first two until they're picked again.

