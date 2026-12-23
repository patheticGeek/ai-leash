# Connectivity

**Settings > Connectivity** lets the AI Leash app on your phone reach this
computer: it tells you when an agent needs you, and you answer from there. See
[On your phone](./mobile.md) for the phone's side. It's off until you turn it
on.

## Pairing a phone

1. On the computer, turn on **Let phones find this computer** in **Settings >
   Connectivity**, then press **Show code** next to **Pair a phone**.
2. On the phone, tap the computer under **Found on your network**, or enter
   its address.
3. Enter the code and tap **Connect**.

The code works once, and only while the settings show it: pressing **Cancel**
or leaving the page ends it. After five wrong tries it stops working too, and
you show a new one. From then on the phone connects by itself.

## Settings

- **Device name** is what phones call this computer. Empty, it's the
  computer's hostname.
- **Let phones find this computer** starts listening for phones and announces
  the computer on the local network. The address it listens on is shown below
  it, with "also reachable over Tailscale" if this computer is on one.
  Turning it off disconnects every phone; they stay paired.
- **Paired phones** lists each phone and whether it's connected. **Revoke**
  disconnects it at once, and it needs a new code to come back.

Announcements reach only the network you're on. Over Tailscale, enter the
computer's address on the phone; the pairing instructions show it.

If a phone can't connect to an address that looks right, a firewall may be in
the way. Let through the port shown in the settings (it stays the same) and,
for the phone to find the computer by itself, mDNS (UDP port 5353).

## What a phone can do

A paired phone sees the threads in the nav panel (their titles, projects and
state) and the permission requests and questions that wait, with the command
or file they're about. It can answer those, and nothing else: it can't start a
turn, read a thread or change a setting.

An answer from the phone counts exactly like one in the window. Whichever
comes first is used, and the request disappears from the other.

**The connection isn't encrypted on a plain local network.** Someone on the
same Wi-Fi who can record its traffic could read the requests and take over
the phone's place. Tailscale encrypts, so use it on networks you don't trust.

## How it works

The server is part of `ai-leash-core`, in `crates/core/src/remote/`:

| File | What it does |
|---|---|
| `mod.rs` | the settings (`remote.json` in the config folder), starting and stopping, the commands Settings calls |
| `hub.rs` | what phones are told; the only hook into the rest of the app |
| `server.rs` | the WebSocket at `ws://<address>/remote` |
| `pairing.rs` | codes and tokens |
| `discovery.rs` | the mDNS announcement, and this computer's addresses |

The messages are `crates/protocol/src/remote.rs`, as
`packages/core/src/remote/messages.ts` defines them. The app adds only the
commands (`commands/remote.rs`) and the wiring in `lib.rs`.

- **One hook.** The app's `AppContext` sends every event to the window and to
  `PhoneSink` (`event_sink::FanOut`), which picks what phones need (`thread://changed`, `thread://generating`, `permission://request` and
  `resolved`, `elicitation://request` and `resolved`, `board://changed`), and
  `notifications.rs` tells it when a turn ends. What a phone sees of a thread
  is compared with what it was last told, so it only hears of changes.
- **The same answers.** `server.rs` calls `respond_permission` and
  `respond_elicitation`, the commands the window calls.
- **The port** is one the system picks the first time, then kept, so the
  address a phone remembers stays right. If something else has taken it, a new
  one is picked.
- **The announcement** is the DNS-SD service `_ai-leash._tcp`, named after the
  device name. It's taken back when the switch goes off or the app quits.
- **A phone's token** is 32 random bytes, given to it once when it pairs. The
  database (`paired_phones`) keeps only its SHA-256.
- **Pings** go out every 20 seconds; a phone silent for 20 more is
  disconnected. A connection that says nothing useful in 10 seconds is
  closed, and so is any from a web page (it has an `Origin` header).
