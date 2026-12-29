// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

import type { AgentCheck, AgentParams, Empty, PickParams, SendsToPhones } from "./host.ts";

/**
 * What the user lets a phone do, least first. Each includes those before it.
 */
export type AccessLevel = "read" | "read_write" | "unknown";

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
 * Something an agent program was told or said, as the protocol has it.
 */
export type AgentMessage = { threadId: string, direction: MessageDirection, 
/**
 * Which message (`session/update`).
 */
event: string, payload: unknown, };

export type AgentMessagesEvent = { "type": "messages", messages: Array<AgentMessage>, };

/**
 * One that's installed, to add as an agent as it is.
 */
export type AgentProgram = { 
/**
 * For the agent it becomes, so it can be told whether it's added.
 */
id: string, name: string, launchCommand: string, };

export type AgentPrograms = { programs: Array<AgentProgram>, 
/**
 * Model servers that answer at their default address on this computer.
 * Left out: none.
 */
servers: Array<AgentServer>, };

/**
 * A model server that's running, to add as a provider as it is.
 */
export type AgentServer = { 
/**
 * For the agent it becomes.
 */
id: string, name: string, 
/**
 * Like `localhost:11434`.
 */
host: string, };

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

export type AnswerPairRequestParams = { requestId: string, isAllowed: boolean, };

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

export type Connectivity = { 
/**
 * Paired phones may connect, and new ones ask to.
 */
isEnabled: boolean, 
/**
 * It's announced on the local network, while `isEnabled`.
 */
isDiscoverable: boolean, sends: SendsToPhones, 
/**
 * Empty: `defaultName`.
 */
deviceName: string, 
/**
 * The hostname, marked as such in a dev build.
 */
defaultName: string, 
/**
 * `ip:port`, while phones can connect. So is the next.
 */
lanAddress?: string, tailscaleAddress?: string, 
/**
 * Why it isn't listening, or can't be found, though it's on.
 */
error?: string, 
/**
 * Phones waiting to be let in or not, the oldest first.
 */
requests: Array<PairRequest>, phones: Array<PairedPhone>, };

export type ConnectivityEvent = { "type": "changed", connectivity: Connectivity, };

/**
 * How the desktop's window looks and behaves, and this computer's
 * notifications. Only the window has them, so they may change as they like;
 * an older version's file has fewer of them.
 */
export type DevicePreferences = { 
/**
 * Enter inserts a newline in the composer and Ctrl+Enter sends.
 */
composeMode: boolean, 
/**
 * Most lines the composer grows to before it scrolls.
 */
composerMaxRows: number, 
/**
 * Maximum width of the transcript column.
 */
transcriptWidth: "sm" | "md" | "lg" | "xl" | "full", 
/**
 * Folds a finished turn's thinking, tool calls and intermediate text into
 * one "Worked for" row above its final reply.
 */
collapseFinishedTurns: boolean, 
/**
 * Shows the rotating suggestions on a new thread's page.
 */
showNewThreadHints: boolean, 
/**
 * Captures what the agents are told and say, and shows the floating
 * devtools icon.
 */
debugModeEnabled: boolean, 
/**
 * Shows project, thread and ACP session ids in the title bar.
 */
debugShowIds: boolean, 
/**
 * CSS `font-family` lists put ahead of the built-in stacks; empty: only
 * the built-in stack. Sizes are px.
 */
uiFontFamily: string, uiFontSize: number, codeFontFamily: string, codeFontSize: number, 
/**
 * Where board task threads go in the nav panel's thread list: mixed in by
 * recency, grouped above the rest, or nowhere.
 */
sidebarTaskThreads: "all" | "top" | "hide", 
/**
 * Threads grouped under their project, or one list across projects with
 * the boards in their own section above it.
 */
sidebarLayout: "project" | "flat", 
/**
 * Lines a terminal keeps above its screen, also the most it saves to show
 * again after a restart.
 */
terminalScrollbackLines: number, 
/**
 * How an `.html` file opens: as its page, or as its source in the editor.
 */
htmlOpensAs: "preview" | "source", 
/**
 * The order a project's board is in until another is picked there.
 */
boardSort: "manual" | "created-desc" | "created-asc" | "updated-desc" | "updated-asc", 
/**
 * Shows the names of the board's tools beside their icons.
 */
boardToolNames: boolean, 
/**
 * The agents' quota bars at the foot of the nav panel.
 */
showUsageInSidebar: boolean, 
/**
 * The agents (ids) whose quota card the nav panel shows, at most two.
 * `null` until chosen: the first two that have any.
 */
sidebarUsageAgents: Array<string> | null, 
/**
 * The master switch, then one for each thing "Send to phones" has too.
 */
notificationsEnabled: boolean, notifyOnComplete: boolean, notifyOnFailed: boolean, notifyOnUsageLimit: boolean, 
/**
 * Questions and permission requests.
 */
notifyOnPrompts: boolean, 
/**
 * Plays the system's notification sound.
 */
notificationSound: boolean, 
/**
 * Flashes the taskbar or dock icon while an ask or permission waits.
 */
notifyAttention: boolean, 
/**
 * The sites the Browser tab may load besides this computer's own servers:
 * hosts, `*.` in front for every subdomain too. This device's, so that no
 * phone can let a site in here.
 */
browserAllowedSites: Array<string>, 
/**
 * The browser the Browser tab runs its pages in: a path, or a name on
 * `PATH`. Empty: the first one found. This device's, so that no phone can
 * have a program started here.
 */
browserProgram: string, };

export type DevicePreferencesEvent = { "type": "changed", preferences: DevicePreferences, };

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
 * Seen from AI Leash.
 */
export type MessageDirection = "received" | "sent";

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

/**
 * A new phone that asks to be let in.
 */
export type PairRequest = { id: string, 
/**
 * What it calls itself.
 */
name: string, 
/**
 * Its IP address.
 */
address: string, };

export type PairedPhone = { id: string, name: string, isConnected?: boolean, 
/**
 * Epoch seconds, as the next.
 */
pairedAt: number, lastSeenAt: number, access: AccessLevel, };

export type PhoneParams = { phoneId: string, };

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

/**
 * To `SendsToPhones`.
 */
export type SendsPatch = { finished?: boolean, failed?: boolean, usageLimit?: boolean, prompts?: boolean, };

export type SetPhoneAccessParams = { phoneId: string, access: AccessLevel, };

/**
 * What's left out stays.
 */
export type UpdateConnectivityParams = { isEnabled?: boolean, isDiscoverable?: boolean, deviceName?: string, sends?: SendsPatch, };

export type UpdateDevicePreferencesParams = { 
/**
 * What's left out stays. One that's of the wrong type refuses the whole
 * change.
 */
changes: Partial<DevicePreferences>, };

export type VisibleThreadsParams = { threadIds: Array<string>, };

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
   * The same of an agent as the window's form has it, saved or not. Without
   * a key, the one saved for it is used.
   */
  "agents.check_setup": { params: SaveAgentParams; result: AgentCheck };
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
   * Does nothing: the host keeps what a shell shows. Here for a window that
   * still says.
   */
  "terminals.save_screen": { params: SaveScreenParams; result: Empty };
  /**
   * Does nothing: a shell is kept until it's closed, in whoever's tab it is.
   */
  "terminals.keep": { params: KeepTerminalsParams; result: Empty };
  /**
   * Changes the window's own.
   */
  "device_preferences.update": { params: UpdateDevicePreferencesParams; result: Empty };
  /**
   * Changes Settings > Connectivity.
   */
  "connectivity.update": { params: UpdateConnectivityParams; result: Empty };
  /**
   * Lets a phone in, or not. `not_found` once it stopped waiting.
   */
  "connectivity.answer_request": { params: AnswerPairRequestParams; result: Empty };
  /**
   * What a phone may do from now on, also while it's connected.
   */
  "connectivity.set_phone_access": { params: SetPhoneAccessParams; result: Empty };
  /**
   * Forgets a phone, and ends its connection.
   */
  "connectivity.revoke_phone": { params: PhoneParams; result: Empty };
  /**
   * The threads on screen. While the window has the focus, there are no
   * notifications about these.
   */
  "window.set_visible_threads": { params: VisibleThreadsParams; result: Empty };
};

export type HostLocalTopics = {
  /**
   * How the agents are set up (Settings > Agents).
   */
  "agent_settings": { params: Empty; state: AgentSettings; event: AgentSettingsEvent };
  /**
   * The preferences of the window.
   */
  "device_preferences": { params: Empty; state: DevicePreferences; event: DevicePreferencesEvent };
  /**
   * Whether phones may connect, and which do (Settings > Connectivity).
   */
  "connectivity": { params: Empty; state: Connectivity; event: ConnectivityEvent };
  /**
   * What the agent programs are told and say, from now on (Settings >
   * Debug).
   */
  "agent_messages": { params: Empty; state: Empty; event: AgentMessagesEvent };
};
