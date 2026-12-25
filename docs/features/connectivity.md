# Connectivity

**Settings > Connectivity** lets the AI Leash app on your phone reach this
computer: it tells you when an agent needs you, and you answer from there. See
[On your phone](./mobile.md) for the phone's side. It's off until you turn it
on.

## Pairing a phone

1. On the computer, turn on **Allow connections from other devices** in
   **Settings > Connectivity**.
2. On the phone, tap the computer under **Found on your network** (that needs
   **Let other devices find this computer**), or enter its address and tap
   **Connect**.
3. On the computer, press **Allow**.

The request is listed under **Requests** in **Settings > Connectivity**, with
the phone's name and address. When that page isn't open, a message says
which phone is trying to connect, and its **Show** button takes you there. When AI
Leash isn't the window you're in, you also get a desktop notification that does
the same when clicked, unless notifications are off.

A request goes away after 2 minutes, or when the phone cancels it. From then on
an allowed phone connects by itself. If it has to be added again, because the
app lost its settings for this computer or the address changed, it's let in
without asking for as long as it's under **Paired devices**. A phone whose app was
reinstalled is a new one. A phone picks its own name, so allow only
a request you were expecting.

## Settings

- **Device name** is what other devices call this computer. Empty, it's the
  computer's hostname, with "(dev)" after it in a development build.
- **Allow connections from other devices** lets paired devices connect and new
  ones ask to. The address it listens on is shown below it, with "also
  reachable over Tailscale" if this computer is on one. Turning it off
  disconnects every device; they stay paired.
- **Let other devices find this computer** announces it on the local network,
  so the phone app can list it. Off, which it is until you turn it on, a phone
  needs the address typed in. It makes no difference to phones already paired.
  It turns off by itself as soon as you allow a device, and when one that was
  already paired connects. Turn it on again to add another. A device that was
  connected all along doesn't count, so with nothing to add it stays on until
  you turn it off.
- **Send to phones** has a switch for each thing a phone is told, all on until
  you turn one off. They're there while connections are allowed, and count for
  every phone. This computer doesn't send what's off, so it never reaches a
  phone. The phone's [settings](./mobile.md#settings-of-the-phone) say what's on, and can't change it:
  - **Thread finished**: an agent finished its turn.
  - **Thread failed**: a turn ended in an error, with a line of what went wrong.
  - **Usage limit reached**: a thread ran into its agent's usage limit, and
    when that resets.
  - **Questions and permission requests**: off, the phone doesn't notify you of
    them or show them, and you answer on the computer. Its thread list still
    says that the thread waits.
- **Paired devices** lists each phone, when it was paired and when it was last
  connected, and has what it may do ([below](#what-a-phone-can-do)):
  - **Read** or **Read & write**. Every phone starts on **Read**. Choosing **Read &
    write** asks you to confirm it.
  - **Remove** disconnects the phone at once, and it has to ask again. Do that
    when you no longer have it.

  A change counts at once, also for a phone that's connected.

Announcements reach only the network you're on. Over Tailscale, enter the
computer's Tailscale address on the phone, with the same port.

If a phone can't connect to an address that looks right, a firewall may be in
the way. Let through the port shown in the settings (it stays the same) and,
for the phone to find the computer by itself, mDNS (UDP port 5353).

## What a phone can do

You choose that for each phone, under **Paired devices**:

| Access | The phone can |
|---|---|
| **Read** | see the projects and threads in the nav panel (their titles, state and how many sub-agents and background terminals run under them) and, unless you switched them off, the permission requests and questions that wait, with the command or file they're about, and answer those. It can also read every thread, as it goes on, with its tool calls and what they gave, its sub-agents and side threads, the usage limit it waits on, and how much of their limits your agents have used, look at the projects' boards and their tasks, see what changed in their checkouts and the comments on it, open the files in those checkouts (of those git ignores, such as `.env`, it only sees the names), see their branches and worktrees, and read this computer's preferences (what new threads start with, not how this window looks). Nothing else: it can't write in a thread, start a turn, comment, or change a file, a branch, a task or a setting |
| **Read & write** | also open the files git ignores, send messages, resume a thread after a usage limit, rename, finish and delete threads, remove projects from AI Leash (with their boards and threads, not their folders), start agents, add, change, move, start, finish and delete tasks and epics, comment on changes and send those comments, switch branches, make and delete branches and worktrees, change this computer's [preferences](./ui-shell.md#where-preferences-are-kept), read and write what's typed in your message boxes ([drafts](./threads.md#drafts)), and run commands of its own: use terminals, send a `!command`, and run, add or edit Actions |

Of what **Read & write** adds, the phone app has
[writing in a thread](./mobile.md#writing-in-a-thread), `!command`
included, [starting one](./mobile.md#starting-a-thread), also in a new worktree,
[renaming, finishing and deleting them](./mobile.md#what-you-can-do-to-a-thread),
[resuming one](./mobile.md#usage-limits) after a usage limit,
[the board](./mobile.md#a-projects-board),
[commenting on changes](./mobile.md#what-changed) and
[branches and worktrees](./mobile.md#branches-and-worktrees) so far. Finishing a task there removes its worktree, as here. What's typed in a message box is the same here and there. It has no screens yet for the rest, this computer's preferences among it.

A thread that's started on the phone appears in this window's nav panel. The window
stays on what you're looking at.

What's picked or done on the phone shows in this window too: another model,
effort or permission for a thread that's open here, its queue, its review comments, and a thread that was
cleared or compacted. One that's deleted on the phone closes here.

**Send to phones** is about what a phone is told by itself. A thread it opens
shows everything in it, also with **Questions and permission requests** off: only
answering isn't possible then.

Anyone holding the phone can do what it can. With **Read & write** that's running
any command on this computer, so give it only to a phone you trust that far.

This computer checks every request, whatever the phone's app thinks it may do. Over
an unencrypted connection (below) a phone only gets the list and answers
prompts: it can't read threads.

An answer from the phone counts exactly like one in the window. Whichever
comes first is used, and the request disappears from the other.

The connection is encrypted, and the phone remembers this computer from when you
allowed it ([Encryption](./mobile.md#encryption)). Only a phone whose app is too
old for that still connects unencrypted: someone on the same Wi-Fi could read
the requests and take over its place. Update its app, or use Tailscale, which
encrypts too.

## How it works

The server is part of `ai-leash-core`, in `crates/core/src/remote/`:

| File | What it does |
|---|---|
| `mod.rs` | the settings (`remote.json` in the config folder), starting and stopping, the commands Settings calls |
| `hub.rs` | what phones are told; the only hook into the rest of the app |
| `server.rs` | the WebSocket at `wss://<address>/remote` |
| `tls.rs` | the certificate |
| `rpc.rs` | what a phone asks for and follows, and whether it may |
| `transcript.rs` | a thread's messages and events as a phone gets them, a page at a time |
| `compose.rs` | writing in a thread: messages, the queue, who answers, mentions, files from the phone |
| `new_thread.rs` | starting a thread: the projects, checkouts and defaults to pick from, and its first message |
| `thread_actions.rs` | renaming, finishing and deleting threads, side threads, deleting sub-agents |
| `board.rs` | a project's board: its tasks and epics, starting and finishing tasks |
| `review.rs` | what changed in a checkout, a page at a time, and the comments on it |
| `files.rs` | the files of a checkout, to look at: folders, search, text a page at a time |
| `git.rs` | a checkout's branches and its project's worktrees: listing, switching, making and deleting them |
| `preferences.rs` | this computer's preferences, to read and to change |
| `drafts.rs` | what's written in the message boxes, the same for this window and every phone |
| `usage_limits.rs` | how much of their limits the agents have used, resuming after a usage limit or not |
| `pairing.rs` | requests and tokens |
| `discovery.rs` | the mDNS announcement, and this computer's addresses |

The messages are `crates/protocol/src/remote.rs`, as
`packages/core/src/remote/messages.ts` defines them. A phone's app can be older
or newer than this one: [AI Leash on your phone](./mobile.md#how-it-works) has
how the two keep working together. The app adds only the
commands (`commands/remote.rs`) and the wiring in `lib.rs`.

- **One hook.** The app's `AppContext` sends every event to the window and to
  `hub.rs`'s `PhoneSink` (through `event_sink::FanOut`), which picks what phones
  need: `thread://changed`, `thread://generating`, `permission://request` and
  `resolved`, `elicitation://request` and `resolved`, `board://changed`, `review://changed`, `drafts://changed`,
  `sub_agent://lifecycle`, `bg-terminal://changed`.
  `notifications.rs` tells it when a turn ends. What a phone sees of a thread
  is compared with what it was last told, so it only hears of changes.
- **A thread's own events** (`thread://<id>/…`) go to the phones that follow it, as
  `transcript.rs` makes them, and aren't looked at when none does. Two things the window
  knows by itself are told apart from them: a message was written
  (`on_message_saved`), and the thread was cleared or compacted
  (`on_history_replaced`).
- **A project's board** is told to the phones that follow it, once a change to it has
  settled (200 ms), and only that it changed: they read it again.
- **Review comments** are in the database (`crates/core/src/review.rs`), for the window and
  phones alike. A change to a thread's is told to both, and they read them again.
- **What's switched off is left out in `hub.rs`**, the only place that sends. With
  prompts off, a thread that waits has `waitingFor` instead. Switching prompts on or
  off sends every phone a new snapshot, so one that waits right then appears or goes.
- **The projects** are the ones the nav panel lists, by its names and in its order.
  Only the window knows those, so it tells the backend (`set_nav_projects`)
  whenever they change. Until it has, phones get the projects with threads, in
  the order they were added.
- **Usage limits** are the ones the app itself recognises, for the banner in the
  thread (`acp/rate_limit.rs`).
- **The same answers.** `server.rs` calls `respond_permission` and
  `respond_elicitation`, the commands the window calls.
- **Requests.** `rpc.rs` maps each method a phone can call onto what the app's
  own command calls, and runs it beside the connection, so a slow one holds
  up nothing else. Each says what the phone has to be allowed (`Access`:
  `Read` or `ReadWrite`). What needs more than the phone
  has is answered `not_allowed`, as is every request on an unencrypted
  connection. Requests and subscriptions end with the connection.
- **Writing** goes through the queue the window uses (`thread/queue.rs`), with the agent
  that's saved for the thread. What a phone picks is saved there first, and
  `thread://picked` tells the window, which holds the pick of a thread it has open.
  `thread://<id>/replaced` has it read a thread anew that a phone cleared or
  compacted. Those run to their end even if the phone goes meanwhile.
- **What a phone may do** is in the database with the phone (`access` in
  `paired_phones`), and in memory (`AccessByPhone`) from when it
  connects: it's checked for every request, subscription and event, on the
  connection's task, which mustn't wait for the database. `set_phone_access`
  changes both. A connected phone is then told, and each topic it may no longer
  follow ends with `unsubscribed` and `not_allowed`. A request already under way
  is still answered.
- **The port** is one the system picks the first time, then kept, so the
  address a phone remembers stays right. If something else has taken it, a new
  one is picked. A development build keeps its settings, and so its port, apart
  from an installed one's, so both can run at once.
- **The announcement** is the DNS-SD service `_ai-leash._tcp`, named after the
  device name. If something else on the network already has that name, it's
  announced as "name (2)" (`mdns-sd` does this). Its TXT entry `id` is this
  computer's id, so a phone can leave out the computers it has. It's taken back
  when either switch goes off, a device is allowed or connects, or the app
  quits.
- **A request** lasts as long as the phone's connection, at most 2 minutes. A
  phone only sends one when its user just picked this computer (`pair` in
  `hello`): one that was removed and comes back by itself is turned away
  without asking. One address can ask 5 times in 10 minutes (fail2ban's
  defaults), counted anew once a request from it is allowed.
- **This computer's id** is random, made when the server first starts, and goes to
  phones with its name: a phone that adds it again at another address knows it's
  the same one. It's no secret.
- **The certificate** is made when the server first starts and signed by itself.
  It's kept with its private key in `remote-certificate.pem` in the config folder,
  which only your user can read. It has no names in it and doesn't expire. Phones know this
  computer by it, so without the file each has to be added again. If it can't be
  read, the server doesn't start and Settings says why, rather than make another.
- **Phones too old to encrypt** use the same port: the first byte of a connection
  says which kind it is. The answer to an unencrypted one has the header
  `X-AI-Leash-TLS`, for a phone that could have encrypted.
- **A phone's token** is 32 random bytes, given to it once when it's allowed. The
  database (`paired_phones`) keeps only its SHA-256.
- **A phone's id** lets it back in without asking, when its user connects to this
  computer and it's still in the list. It gets a new token then, and the old one
  stops working. So the id is a secret too: the database and the settings have
  only its SHA-256, and a phone says a different one to each computer, so one
  computer can't use what it heard at another. It tells them apart by their
  certificates, or, unencrypted, by the header `X-AI-Leash-Id` in the WebSocket's
  handshake. So a phone paired unencrypted has another id once it's updated. Its
  token says which phone it is, and it gets a new one then.
- **A phone that's gone** is nothing special, for however long: it isn't logged, and
  the settings say when it was last connected.
- **Pings** go out every 20 seconds; a phone silent for 20 more is
  disconnected. A connection that says nothing useful in 10 seconds is
  closed, and so is any from a web page (it has an `Origin` header).
