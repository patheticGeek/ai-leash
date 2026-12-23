# AI Leash on your phone

An Android app that tells you when an agent needs you and lets you answer from
the phone. It's a remote for the AI Leash on your computer: agents, projects
and history stay there.

**It's an early build.** The desktop app can't be connected to yet, so for now
the phone app only works with its built-in demo. It isn't released; build it
from `apps/mobile`.

## What it does

- **Connects to your computer** over the same network or Tailscale. You enter
  its address and port, and a pairing code the first time. Nothing goes
  through a server of ours. When the connection drops, it reconnects by
  itself, waiting a little longer each time.
- **Lists your threads**: which ones wait for you, run, finished or failed.
  Reading a thread on the phone isn't possible yet.
- **Notifies you** when an agent finishes, asks for permission or asks a
  question. The three kinds can be silenced separately in Android's settings.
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
finish a turn or lose the connection. They act after 8 seconds, so you can
lock the phone or open another app first.

## How it works

A foreground service (`LinkService`, in the app's own `host-link` Tauri plugin)
holds the connection, so it doesn't depend on a screen being open. The
messages are JSON over one WebSocket, typed in `packages/core/src/remote/`:

| From | Message | What it's for |
|---|---|---|
| phone | `hello` | opens: protocol version, the phone, its token or a pairing code |
| computer | `welcome` | accepted; hands out the token after pairing |
| computer | `refused` | not paired, wrong code, or versions too far apart; the phone waits for the user to connect again |
| computer | `snapshot` | every thread and waiting prompt, after each connect |
| computer | `thread`, `thread_removed` | a thread changed |
| computer | `prompt`, `prompt_resolved` | a permission request or question came or went |
| computer | `turn_finished` | what the desktop would notify about |
| phone | `answer_permission`, `answer_elicitation` | your answer |
| both | `subscribe_thread`, `thread_event` | a thread's transcript, live (not used yet) |

### What the desktop has to provide

- **A WebSocket server** at `ws://<address>/remote`, off until the user turns
  it on, that speaks the messages above from the events it already has
  (`permission://request`, `elicitation://request` and their `resolved`, the
  thread list, the turn ends that `notifications.rs` picks out).
- **Pairing**: a code shown on the computer that a phone trades for a token of
  its own, and a list of paired phones to revoke.
- **Pings** of its own on an idle connection. A sleeping phone stops its
  timers but wakes for what arrives, so the computer has to be the one to
  notice a dead connection quickly.
- **Encryption on a plain local network.** Tailscale encrypts; Wi-Fi traffic
  between two devices may not be, and the messages carry commands and the
  token. A self-signed certificate whose fingerprint comes with the pairing
  code would do. Until then the app allows unencrypted connections.
