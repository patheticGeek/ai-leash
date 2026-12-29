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
  phone. This computer's own [notifications](./notifications.md#settings) have
  the same four, switched apart from these. The phone's [settings](./mobile.md#settings-of-the-phone) say what's on, and can't change it:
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
| **Read** | see your projects, threads (with the images attached in them), boards, files, diffs, branches, worktrees, which terminals are open and what's in them, and, unless you switched them off, the permission requests and questions that wait, and answer those. It changes nothing else, and doesn't get what's in files that git ignores |
| **Read & write** | also send messages, resume a thread after a usage limit, rename, finish and delete threads, remove projects from AI Leash (with their boards and threads, not their folders), start agents and tasks, change boards, files, branches, worktrees and settings, and run commands of its own: open, type into, name and close terminals, send a `!command`, and run, add or edit Actions |

The phone app has no screens yet for most of this. On **Read** it lists the projects and
threads, shows what's in a thread, notifies you and answers. Of what **Read & write**
adds, it has [writing in a thread](./mobile.md#writing-in-a-thread), `!command`
included and also from a notification,
[starting one](./mobile.md#starting-a-thread), also in a new worktree,
[renaming, finishing and deleting them](./mobile.md#what-you-can-do-to-a-thread),
[resuming one](./mobile.md#usage-limits) after a usage limit,
[the board](./mobile.md#a-projects-board), [the computer's own
settings](./mobile.md#a-computers-own-settings) (of the agents, only which is the default),
[commenting on changes and files](./mobile.md#what-changed) and
[switching branches and managing worktrees](./mobile.md#branches-and-worktrees) so far;
looking at [a checkout's files](./mobile.md#files) needs only **Read**. Finishing a task there removes its worktree, as here.

A thread that's started on the phone appears in this window's nav panel. The window
stays on what you're looking at.

Comments on a checkout's changes are the same ones here and on the phone.

**Send to phones** is about what a phone is told by itself. A thread it opens
shows everything in it, also with **Questions and permission requests** off: only
answering isn't possible then.

Neither lets it choose who may connect, what a phone may do or how your agents are set
up. Only this computer's own window can.

Anyone holding the phone can do what it can. With **Read & write** that's running
any command on this computer, so give it only to a phone you trust that far.

The phone also [keeps what it has opened](./mobile.md#reading-a-thread), to read without
a connection. Removing it here doesn't erase that; removing this computer on the
phone does.

This computer checks every request, whatever the phone's app thinks it may do.

An answer from the phone counts exactly like one in the window. Whichever
comes first is used, and the request disappears from the other.

The connection is always encrypted, and the phone remembers this computer from
when you allowed it ([Encryption](./mobile.md#encryption)). A phone whose app is
too old for that is told to update it, and gets nothing else.

Updating the computer forgets the phones that were paired before connections were
always encrypted: what they said went over the network for anyone to read. Once
its app is updated too, each asks once more, under **Requests**.

## How it works

The server is part of `ai-leash-core`, in `crates/core/src/remote/`:

| File | What it does |
|---|---|
| `mod.rs` | the settings (`remote.json` in the config folder), starting and stopping, and what Settings shows and does (the topic `connectivity`, `connectivity.update`, `answer_request`, `set_phone_access` and `revoke_phone`) |
| `hub.rs` | what phones are told; the only hook into the rest of the app |
| `server.rs` | the WebSocket at `wss://<address>/remote`, and a line to the host API (`crates/core/src/host/`) for each phone |
| `tls.rs` | the certificate |
| `pairing.rs` | requests and tokens |
| `discovery.rs` | the mDNS announcement, and this computer's addresses |

The messages are `crates/protocol/src/remote.rs`, as
`packages/core/src/remote/messages.ts` defines them. A phone's app can be older
or newer than this one: [AI Leash on your phone](./mobile.md#how-it-works) has
how the two keep working together. What Settings uses is `Local`: only the
computer's own window can change who may connect.

- **One hook.** `hub.rs` hears what phones need: `board/mod.rs` tells it when a
  board changed, `thread/list.rs` when a thread or its sub-agents did,
  `bg_terminals.rs` when what runs in the background did, `prompts.rs` when an
  agent asks
  something and when that's settled, and `notifications.rs` when a turn ends. What a phone sees of a thread
  is compared with what it was last told, so it only hears of changes.
- **What's switched off is left out in `hub.rs`**, the only place that sends. With
  prompts off, a thread that waits has `waitingFor` instead. Switching prompts on or
  off sends every phone a new snapshot, so one that waits right then appears or goes.
- **The projects** are the ones the nav panel lists, by the same names and in the
  same order: the backend has one list for both (`projects.rs`,
  [Choosing a project and thread](./ui-shell.md#choosing-a-project-and-thread)).
- **Usage limits** are the ones the app itself recognises, for the banner in the
  thread (`acp/rate_limit.rs`).
- **The same answers.** `server.rs` answers through `answer_permission` and
  `answer_question` in `prompts.rs`, which the window's methods call too.
- **What a phone may do** is in the database with the phone (`access` in
  `paired_phones`), and in memory (`AccessByPhone`) while the app runs: it's looked up
  before each of the phone's messages, on the connection's task, which mustn't wait for
  the database. `connectivity.set_phone_access` changes both. A connected phone is then
  told, each topic it may no longer follow ends with `not_allowed`, and the others start
  over, as what's in them can depend on it. A request already under way is still
  answered.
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
  says which kind it is. An unencrypted one is never served. It hears `refused`
  with `phone_too_old`, which the released app shows as **Update AI Leash on your
  phone**, and is closed. The answer to its WebSocket has the header
  `X-AI-Leash-TLS`, for a newer phone that only asks whether this computer can
  encrypt.
- **A phone's token** is 32 random bytes, given to it once when it's allowed. The
  database (`paired_phones`) keeps only its SHA-256.
- **A phone's id** lets it back in without asking, when its user connects to this
  computer and it's still in the list. It gets a new token then, and the old one
  stops working. So the id is a secret too: the database and the settings have
  only its SHA-256, and a phone says a different one to each computer, which it
  tells apart by their certificates. So one computer can't use what it heard at
  another.
- **A phone that's gone** is nothing special, for however long: it isn't logged, and
  the settings say when it was last connected.
- **Pings** go out every 20 seconds; a phone silent for 20 more is
  disconnected. A connection that says nothing useful in 10 seconds is
  closed, and so is any from a web page (it has an `Origin` header).
