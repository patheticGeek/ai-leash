# AI Leash on your phone

An Android app that tells you when an agent needs you and lets you answer from
the phone. It's a remote for the AI Leash on your computer: agents, projects
and history stay there.

**It's an early build.** It isn't released; build it from `apps/mobile`.

## Connecting

On the computer, turn on **Allow connections from other devices** and **Let
other devices find this computer** in **Settings > Connectivity**. On the phone,
tap the computer under **Found on your network**. The phone waits, and once you
press **Allow** on the computer it's connected.

If the computer isn't listed, enter the address it shows, port included. That's
also how to connect over Tailscale, which the list doesn't reach. Android 17
asks before the app may look around the network.

The computer only asks the first time. If nobody answers within 2 minutes, or
you press **Deny**, the phone says so and you can try again. If the computer's
address changes, the phone doesn't follow it by itself: tap **Disconnect** in
its settings and connect again. [Connectivity](./connectivity.md) has the
computer's side.

## What it does

- **Connects to your computer** over the same network or Tailscale. Nothing
  goes through a server of ours. When the connection drops, it reconnects by
  itself, waiting a little longer each time.
- **Lists your threads**: which ones wait for you, run, finished, failed or
  reached their usage limit. **Idle** is one that hasn't run since AI Leash was
  started on the computer, or that you stopped.
  Reading a thread on the phone isn't possible yet.
- **Notifies you** when an agent finishes, fails (with what went wrong), reaches
  its usage limit (with when that resets), or asks for permission or asks a
  question. Android's settings can silence each of these four kinds. To not have
  one sent at all, use **Send to phones** in the computer's **Settings >
  Connectivity**.
- **Stays connected in the background.** While it does, Android shows a
  notification with the state of the connection and a **Disconnect** button.

## Distraction killer

With **Settings > Distraction killer** on, a permission request or a question
takes over the whole screen until you answer it or press **Not now**, which
leaves it waiting. It needs two permissions from Android, which the settings
ask for:

- **Over the lock screen** turns the screen on when the phone is locked.
  Anyone holding the phone can then answer without unlocking it.
- **Over other apps** opens it over the app you're using. Without it, you get
  a notification there instead.

## The demo

**Try the demo** on the first screen connects to a made-up computer. The
buttons at the end of the settings have it ask for permission, ask a question,
finish or fail a turn, reach the usage limit or lose the connection. They act after 8 seconds, so you can
lock the phone or open another app first.

## How it works

A foreground service (`LinkService`, in the app's own `host-link` Tauri plugin)
holds the connection, so it doesn't depend on a screen being open. The
messages are JSON over one WebSocket, typed in `packages/core/src/remote/`:

| From | Message | What it's for |
|---|---|---|
| phone | `hello` | opens: protocol version, the phone, its token; `pair` when its user just picked this computer |
| computer | `pair_pending` | a new phone: the computer's user is being asked |
| computer | `welcome` | accepted; hands out the token when the user just allowed the phone |
| computer | `refused` | declined, nobody answered, asked too often, not paired, or versions too far apart; the phone waits for its user to connect again |
| computer | `snapshot` | every thread and waiting prompt, after each connect and when prompts are switched on or off |
| computer | `thread`, `thread_removed` | a thread changed |
| computer | `prompt`, `prompt_resolved` | a permission request or question came or went |
| computer | `turn_finished` | a turn completed, failed (`error`) or reached the usage limit (`resetsAt`) |
| phone | `answer_permission`, `answer_elicitation` | your answer |
| both | `subscribe_thread`, `thread_event` | a thread's transcript, live (not used yet) |

The computer leaves out what its user switched off. A thread whose prompts are
kept from the phone has `waitingFor`, so the list can still say it waits. The
computer's side is in [Connectivity](./connectivity.md).

**Found on your network** is Android's own service discovery (`Discovery.kt`)
looking for `_ai-leash._tcp`, only while that screen is open. It's a list to
pick from: the phone never connects, or sends its token, to a computer because
of its name.

### Not done yet

- **Encryption on a plain local network.** Tailscale encrypts; Wi-Fi traffic
  between two devices may not be, and the messages carry commands and the
  token. A self-signed certificate that the phone remembers from when it was
  allowed would do. Until then the app allows unencrypted connections.
- **Reading a thread** on the phone (`subscribe_thread`).
