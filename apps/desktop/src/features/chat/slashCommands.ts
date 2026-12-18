import { createContext } from "react";
import type { AcpCommandInfo } from "../../lib/tauriApi";

// Commands we handle ourselves, client-side, rather than sending as a
// prompt — no ACP agent implements a matching request (the protocol
// doesn't define one), so these exist purely as local UI bookkeeping.
// Listed alongside whatever the connected agent advertises (see
// `agentCommands`) so they show up in the same autocomplete popover; a
// local command wins over an agent-advertised one of the same name.
export const LOCAL_COMMANDS: AcpCommandInfo[] = [
  {
    name: "clear",
    description: "Clear this conversation's history",
    hint: null,
  },
  { name: "model", description: "Open the model/agent picker", hint: null },
  { name: "help", description: "List available commands", hint: null },
];

// Only offered for a backend that can summarize (`caps.compaction`) — an
// ACP agent's real context lives inside its own subprocess, so there's
// nothing to compact from out here, and some agents implement a genuine
// "/compact" of their own that intercepting the name locally would
// otherwise shadow. Kept separate from `LOCAL_COMMANDS` so an
// agent-advertised "/compact" passes straight through as a normal prompt.
export const COMPACT_COMMAND: AcpCommandInfo = {
  name: "compact",
  description: "Summarize this conversation to reclaim context",
  hint: null,
};

// The app's own commands for a backend: "/compact" only where it can
// summarize (`caps.compaction`) — see `COMPACT_COMMAND`.
export function localCommandsFor(canCompact: boolean): AcpCommandInfo[] {
  return canCompact ? [...LOCAL_COMMANDS, COMPACT_COMMAND] : LOCAL_COMMANDS;
}

// Every command a chat offers: the local ones first, then whatever the
// connected agent advertises, skipping any name a local command already
// covers (see `LOCAL_COMMANDS`).
export function availableCommands(
  canCompact: boolean,
  agentCommands: readonly AcpCommandInfo[],
): AcpCommandInfo[] {
  const local = localCommandsFor(canCompact);
  return [
    ...local,
    ...agentCommands.filter((c) => !local.some((l) => l.name === c.name)),
  ];
}

// The slash command `text` opens with ("/compact", "/review 12" →
// "/review"), when it is one of `commands`: its name runs to the first
// whitespace (so "/acc-def" and "/plugin:cmd" count), and a word that
// isn't a command ("/home/me/notes", "/tmp is full") isn't one. Null
// otherwise.
export function leadingCommand(
  text: string,
  commands: readonly AcpCommandInfo[],
): string | null {
  const name = /^\/(\S+)/.exec(text)?.[1];
  return name && commands.some((c) => c.name === name) ? `/${name}` : null;
}

// The commands of the chat a transcript belongs to, so a sent message that
// ran one shows it highlighted (`ChatEntryRenderer`). Provided by
// `ChatPanel`; a transcript without one (a sub-agent's) highlights none.
export const SlashCommandsContext = createContext<readonly AcpCommandInfo[]>(
  [],
);
