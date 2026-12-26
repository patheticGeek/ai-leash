// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

import type { AgentParams, Empty, PickParams } from "./host.ts";

export type AgentConfig = { 
/**
 * Stays the same when the user names it anew.
 */
id: string, name: string, 
/**
 * Whether the user has it turned on. It may still be `unavailable`.
 */
isEnabled: boolean, 
/**
 * It comes with AI Leash: it can be turned off, but not deleted. Only the
 * host says so, and what's `unavailable`; saving ignores both.
 */
builtin?: BuiltinAgent, 
/**
 * Why it can't be used on this computer, and what to install, for the
 * user.
 */
unavailable?: string, 
/**
 * Left out with `acp`: a program has settings of its own.
 */
nativeSettings?: NativeSettings, } & ({ "kind": "acp", launchCommand: string, } | { "kind": "ollama", 
/**
 * Like `localhost:11434`. Empty: that.
 */
host: string, 
/**
 * The one that was last used. Threads start with it.
 */
model?: string, } | { "kind": "openai_compatible", baseUrl: string, 
/**
 * The key itself never gets out.
 */
hasApiKey?: boolean, model?: string, });

/**
 * One that's installed, to add as an agent as it is.
 */
export type AgentProgram = { 
/**
 * For the agent it becomes, so it can be told whether it's added.
 */
id: string, name: string, launchCommand: string, };

export type AgentPrograms = { programs: Array<AgentProgram>, };

export type AgentSettings = { 
/**
 * Those that are turned off, too. The ones that come with AI Leash go
 * first.
 */
agents: Array<AgentConfig>, 
/**
 * The id of the one that answers when none is picked. Left out: none can.
 */
defaultAgent?: string, 
/**
 * Why API keys are in a settings file as they are, and not in the
 * system's keychain. Left out: none is.
 */
keyStorageError?: string, 
/**
 * Nothing was ever saved here, so there's nothing `agents.import` would
 * replace.
 */
canImport?: boolean, };

export type AgentSettingsEvent = { "type": "changed", settings: AgentSettings, };

/**
 * An agent that comes with AI Leash runs through an adapter AI Leash has for
 * it, or with what its vendor has.
 */
export type BuiltinAgent = { 
/**
 * Its launch command with AI Leash's adapter.
 */
adapterCommand: string, 
/**
 * What that is, for the user.
 */
adapterName: string, 
/**
 * Its launch command without it.
 */
vendorCommand: string, vendorName: string, };

export type ImportAgentsParams = { agents: Array<SaveAgentParams>, defaultAgent?: string, };

export type ImportCommentsParams = { comments: Array<ImportedComment>, };

export type ImportPicksParams = { picks: Array<PickParams>, };

export type ImportProjectsParams = { 
/**
 * In their order.
 */
rootPaths: Array<string>, };

/**
 * One that a window kept itself.
 */
export type ImportedComment = { threadId: string, id: string, 
/**
 * Whole.
 */
path: string, startLine: number, endLine: number, snippet: string, body: string, isRemoved?: boolean, createdAtMs: number, };

export type KeepTerminalsParams = { terminalIds: Array<string>, };

/**
 * For AI Leash's own agent.
 */
export type NativeSettings = { 
/**
 * How many times the model may answer in one turn, from 1 to 10000.
 */
iterationLimit: number, 
/**
 * In tokens. Left out, as the next two: up to the server.
 */
contextSize?: number, maxOutputTokens?: number, 
/**
 * From 0 to 2.
 */
temperature?: number, };

export type SaveAgentParams = { 
/**
 * With an id that isn't there yet, it's a new one.
 */
agent: AgentConfig, 
/**
 * Left out: the one it has stays.
 */
apiKey?: string, };

export type SaveScreenParams = { terminalId: string, 
/**
 * `EarlierScreen.text` after a restart.
 */
text: string, 
/**
 * The window was loaded anew, and the beginning of what the shell said was
 * gone by then, so that `text` may lack what was saved before: the lines
 * since, which go below that.
 */
rest?: string, };

export type HostLocalMethods = {
  /**
   * Adds the projects a window kept itself, up to 0.2. Unlike
   * `projects.add` it takes a folder that isn't there right now.
   */
  "projects.import": { params: ImportProjectsParams; result: Empty };
  /**
   * Takes the picks a window kept itself, up to 0.2, for threads that have
   * none. Those that are gone are passed over.
   */
  "threads.import_picks": { params: ImportPicksParams; result: Empty };
  /**
   * Adds an agent, or changes one.
   */
  "agents.save": { params: SaveAgentParams; result: Empty };
  /**
   * Threads that have it keep it, but it won't answer any more.
   */
  "agents.delete": { params: AgentParams; result: Empty };
  /**
   * The agent programs on this computer that aren't built in, and that AI
   * Leash knows how to run.
   */
  "agents.find_programs": { params: Empty; result: AgentPrograms };
  /**
   * Takes over the agents a window of an older version kept itself. Refused
   * once any were saved here (`AgentSettings.canImport`).
   */
  "agents.import": { params: ImportAgentsParams; result: Empty };
  /**
   * Takes the comments a window kept itself, up to 0.2. Those of threads
   * that are gone are passed over.
   */
  "review.import_comments": { params: ImportCommentsParams; result: Empty };
  /**
   * Saves what a shell's terminal shows, for after a restart. Only the one
   * that draws it can say that.
   */
  "terminals.save_screen": { params: SaveScreenParams; result: Empty };
  /**
   * Forgets the shells that don't run and aren't among these: the window has
   * no tab for them any more.
   */
  "terminals.keep": { params: KeepTerminalsParams; result: Empty };
};

export type HostLocalTopics = {
  /**
   * How the agents are set up (Settings > Agents).
   */
  "agent_settings": { params: Empty; state: AgentSettings; event: AgentSettingsEvent };
};
