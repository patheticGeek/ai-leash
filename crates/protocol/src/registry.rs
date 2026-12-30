//! The host API: every method and topic, one line each. A new one goes here,
//! with its shapes in its group's module; then `ai-leash-core` doesn't build
//! until it has a handler (`host::Handle`, `host::Follow`), and the TypeScript
//! types are generated anew (`generated.rs`).
//!
//! `"<group>.<what>" Marker(Params) -> Result, Access;`, and for a topic
//! `"<name>" Marker(Params) -> State, Event, Access;`. All but the `Local` ones
//! are under the rules in this crate's `AGENTS.md`.

use crate::actions::*;
use crate::agent_settings::*;
use crate::agents::*;
use crate::board::*;
use crate::checkouts::*;
use crate::composer::*;
use crate::connectivity::*;
use crate::drafts::*;
use crate::files::*;
use crate::git::*;
use crate::host::{Access, Empty, Method, Topic};
use crate::preferences::*;
use crate::projects::*;
use crate::prompts::*;
use crate::review::*;
use crate::terminals::*;
use crate::threads::*;
use crate::transcript::*;
use crate::uploads::*;
use crate::usage::*;
use crate::window::*;

methods! { $
    /// The projects, in the user's order. The topic `projects` has the same,
    /// and tells when it changes.
    "projects.list" ProjectsList(Empty) -> ProjectList, Read;
    /// Adds a folder as the last project. One that's there already stays where
    /// it is.
    "projects.add" ProjectsAdd(AddProjectParams) -> ProjectResult, ReadWrite;
    /// The user went to it: it's now the one opened last.
    "projects.open" ProjectsOpen(ProjectParams) -> Empty, ReadWrite;
    /// Names it. Its folder keeps its own name.
    "projects.rename" ProjectsRename(RenameProjectParams) -> Empty, ReadWrite;
    /// Puts the projects in this order.
    "projects.reorder" ProjectsReorder(ReorderProjectsParams) -> Empty, ReadWrite;
    /// Takes it out of the app, with its board and all of its threads. Its
    /// folder stays.
    "projects.remove" ProjectsRemove(ProjectParams) -> Empty, ReadWrite;
    /// The picture its folder uses as its icon (`iconPath`).
    "projects.icon" ProjectsIcon(ProjectParams) -> ProjectIcon, Read;
    /// Adds the projects a window kept itself, up to 0.2. Unlike
    /// `projects.add` it takes a folder that isn't there right now.
    "projects.import" ProjectsImport(ImportProjectsParams) -> Empty, Local;

    /// The threads that aren't done and the first page of those that are, or
    /// the next page of these. The topic `threads` has the same, but for the
    /// later pages, and tells when any thread changes, on a page or not.
    "threads.list" ThreadsList(ThreadListParams) -> ThreadList, Read;
    /// One thread by its id or how that starts, also one no list has: a
    /// sub-agent's.
    "threads.find" ThreadsFind(FindThreadParams) -> FoundThread, Read;
    /// Those of a list, done ones too, that have the words that are searched
    /// for, the latest first.
    "threads.search" ThreadsSearch(SearchThreadsParams) -> FoundThreads, Read;
    /// The items before the ones a client has. Those it has don't change by
    /// it: the topic `thread` tells of these, too, once they do.
    "threads.page" ThreadsPage(ThreadPageParams) -> ThreadPage, Read;
    /// Makes a thread, in the checkout it keeps, and sends its first message or
    /// runs its first command. When that can't be done, nothing is left of it.
    "threads.start" ThreadsStart(StartThreadParams) -> ThreadResult, ReadWrite;
    /// Opens a side thread, a new one or one there is, in the checkout of the
    /// thread it's opened from. A new one starts with that thread's agent,
    /// unless side threads have one of their own.
    "threads.open_side" ThreadsOpenSide(OpenSideThreadParams) -> ThreadResult, ReadWrite;
    /// Picks who answers a thread, and how, from its next message on. An agent
    /// that runs already hears of it at once.
    "threads.pick" ThreadsPick(PickParams) -> Empty, ReadWrite;
    /// Takes the picks a window kept itself, up to 0.2, for threads that have
    /// none. Those that are gone are passed over.
    "threads.import_picks" ThreadsImportPicks(ImportPicksParams) -> Empty, Local;
    /// Names it.
    "threads.rename" ThreadsRename(RenameThreadParams) -> Empty, ReadWrite;
    /// Marks a thread as done, and finishes the task it works on, or takes it
    /// up again.
    "threads.set_done" ThreadsSetDone(SetDoneParams) -> SetDoneResult, ReadWrite;
    /// Says which of its project's tasks a thread works on.
    "threads.link_tasks" ThreadsLinkTasks(LinkTasksParams) -> Empty, ReadWrite;
    /// Has a thread work in another of its project's checkouts from its next
    /// message on, its side threads with it. What isn't committed stays where
    /// it is. Not while a turn runs, and not for a thread that works where
    /// another does, or its project's own.
    "threads.switch_worktree" ThreadsSwitchWorktree(SwitchWorktreeParams) -> Empty, ReadWrite;
    /// Deletes a thread with its side threads and sub-agents, whatever runs.
    /// A sub-agent's own only once it has finished.
    "threads.delete" ThreadsDelete(ThreadParams) -> Empty, ReadWrite;

    /// Sends a message, with what's picked for the thread: at once, or behind
    /// the turn that runs. One that can't be sent after all is in the queue,
    /// with why.
    "threads.send" ThreadsSend(SendParams) -> Empty, ReadWrite;
    /// Stops the turn that runs. What's queued stays there.
    "threads.stop" ThreadsStop(ThreadParams) -> Empty, ReadWrite;
    /// Has the last message answered anew (`ComposerOptions.canRetry`).
    "threads.retry" ThreadsRetry(ThreadParams) -> Empty, ReadWrite;
    /// Runs a command in the thread's folder, and answers once it's over. The
    /// thread has its output then, for the agent too. Not while a turn runs.
    "threads.run_command" ThreadsRunCommand(RunCommandParams) -> Empty, ReadWrite;
    /// Empties the thread, for its agent too. Not while a turn runs.
    "threads.clear" ThreadsClear(ThreadParams) -> Empty, ReadWrite;
    /// Has all that was said summed up, and goes on from that
    /// (`ComposerOptions.canCompact`). Not while a turn runs.
    "threads.compact" ThreadsCompact(ThreadParams) -> Empty, ReadWrite;
    /// Starts the thread's agent, if it isn't running: only then does it say
    /// which commands it has. One that lost its session starts a new one.
    "threads.connect" ThreadsConnect(ThreadParams) -> Empty, ReadWrite;

    /// Changes the text of a message that waits.
    "queue.edit" QueueEdit(EditQueuedParams) -> Empty, ReadWrite;
    /// Takes it out of the queue. It isn't sent.
    "queue.remove" QueueRemove(QueuedMessageParams) -> Empty, ReadWrite;
    /// Puts it at another place in the queue.
    "queue.move" QueueMove(MoveQueuedParams) -> Empty, ReadWrite;
    /// Sends it next, and stops the turn that runs for it.
    "queue.send_now" QueueSendNow(QueuedMessageParams) -> Empty, ReadWrite;

    /// The threads the `@` picker offers: those of the same project, and its
    /// own side threads.
    "composer.mentionable_threads" ComposerMentionableThreads(MentionableThreadsParams) -> MentionableThreads, Read;
    /// The files and folders the `@` picker offers.
    "composer.mentionable_files" ComposerMentionableFiles(MentionableFilesParams) -> MentionableFiles, Read;
    /// What the agent is given at the start of a thread there.
    "composer.starting_context" ComposerStartingContext(CheckoutRef) -> StartingContext, Read;

    /// Begins to send a file, to go with a message.
    "uploads.start" UploadsStart(StartUploadParams) -> StartedUpload, ReadWrite;
    /// The next piece of it.
    "uploads.piece" UploadsPiece(UploadPieceParams) -> Empty, ReadWrite;
    /// That was all of it.
    "uploads.finish" UploadsFinish(UploadParams) -> UploadedFile, ReadWrite;
    /// It won't be sent, whether it's all there or not.
    "uploads.discard" UploadsDiscard(DiscardUploadParams) -> Empty, ReadWrite;
    /// A piece of an image that's attached to a message, for a client on
    /// another computer to show it.
    "attachments.bytes" AttachmentsBytes(AttachmentBytesParams) -> FileBytes, Read;

    /// Lets an agent do what it asks for, or not. `not_found` once somebody
    /// else has answered.
    "prompts.answer_permission" PromptsAnswerPermission(AnswerPermissionParams) -> Empty, Read;
    /// Answers the form of an agent. `not_found` as above.
    "prompts.answer_question" PromptsAnswerQuestion(AnswerQuestionParams) -> Empty, Read;

    /// Asks the agents that can say it which models they have now. The topic
    /// `agents` tells what's new.
    "agents.refresh_models" AgentsRefreshModels(Empty) -> Empty, Read;
    /// Whether a model takes images.
    "agents.sees_images" AgentsSeesImages(ModelParams) -> SeesImages, Read;
    /// Whether the server that has an agent's models answers. It says nothing
    /// of the API key.
    "agents.check_connection" AgentsCheckConnection(AgentParams) -> ConnectionCheck, Read;
    /// The check the user starts on an agent's page: its server is asked, or
    /// its program looked for, and what was found is said in words.
    "agents.check" AgentsCheck(AgentParams) -> AgentCheck, Read;
    /// The same of an agent as the window's form has it, saved or not. Without
    /// a key, the one saved for it is used.
    "agents.check_setup" AgentsCheckSetup(SaveAgentParams) -> AgentCheck, Local;
    /// Looks again whether the agents that come with AI Leash can be used on
    /// this computer. The topic `agents` tells what's new.
    "agents.check_installed" AgentsCheckInstalled(Empty) -> Empty, Read;
    /// Has an agent answer when none is picked. What Settings > Threads has
    /// for that case, like an effort, was for the one before, and is cleared.
    "agents.set_default" AgentsSetDefault(AgentParams) -> Empty, ReadWrite;
    /// Adds an agent, or changes one.
    "agents.save" AgentsSave(SaveAgentParams) -> Empty, Local;
    /// Threads that have it keep it, but it won't answer any more.
    "agents.delete" AgentsDelete(AgentParams) -> Empty, Local;
    /// The agent programs on this computer that aren't built in, and that AI
    /// Leash knows how to run.
    "agents.find_programs" AgentsFindPrograms(Empty) -> AgentPrograms, Local;
    /// Takes over the agents a window of an older version kept itself. Refused
    /// once any were saved here (`AgentSettings.canImport`).
    "agents.import" AgentsImport(ImportAgentsParams) -> Empty, Local;

    /// One task, with what the topic `board` leaves out of it.
    "board.task" BoardTaskGet(TaskParams) -> TaskResult, Read;
    /// One task of any project, by its id or how that starts, as a message
    /// mentions it.
    "board.find_task" BoardFindTask(FindTaskParams) -> FoundTask, Read;
    /// Adds a task. It isn't started by that.
    "board.create_task" BoardCreateTask(CreateTaskParams) -> TaskResult, ReadWrite;
    /// Changes a task, its place too.
    "board.update_task" BoardUpdateTask(UpdateTaskParams) -> Empty, ReadWrite;
    /// Takes a task off the board. Its thread stays, and what that made.
    "board.delete_task" BoardDeleteTask(TaskParams) -> Empty, ReadWrite;
    /// Gives a task its thread, in a worktree of its own if the project is a
    /// git repository, and has that work on it.
    "board.start_task" BoardStartTask(StartTaskParams) -> ThreadResult, ReadWrite;
    /// Moves a task into Done. Its thread is stopped and done too, and its
    /// worktree removed.
    "board.finish_task" BoardFinishTask(FinishTaskParams) -> SetDoneResult, ReadWrite;
    /// What finishing these would lose, before any of them is.
    "board.check_finish" BoardCheckFinish(CheckFinishParams) -> UnfinishedTasks, ReadWrite;
    /// Finishes several tasks. One that would lose work is left as it is,
    /// unless the user agreed to that.
    "board.finish_tasks" BoardFinishTasks(FinishTasksParams) -> UnfinishedTasks, ReadWrite;
    /// Adds an epic after the others.
    "board.create_epic" BoardCreateEpic(CreateEpicParams) -> EpicResult, ReadWrite;
    /// Changes an epic.
    "board.update_epic" BoardUpdateEpic(UpdateEpicParams) -> Empty, ReadWrite;
    /// Deletes an epic. Its tasks stay, in none.
    "board.delete_epic" BoardDeleteEpic(EpicParams) -> Empty, ReadWrite;
    /// Changes how a project's board works.
    "board.update" BoardUpdate(UpdateBoardParams) -> Empty, ReadWrite;
    /// The project's own thread, which works on its board. It's made when it's
    /// asked for first.
    "board.open_thread" BoardOpenThread(ProjectParams) -> ThreadResult, ReadWrite;

    /// What's in a folder.
    "files.list" FilesList(ListFolderParams) -> Folder, Read;
    /// Files by their path. Those git ignores aren't looked at.
    "files.search" FilesSearch(SearchFilesParams) -> FoundFiles, Read;
    /// What git says of the files: those that changed, and those it ignores.
    "files.changes" FilesChanges(CheckoutPageParams) -> FileChanges, Read;
    /// A file's lines, a page of them at a time.
    "files.text" FilesText(ReadTextParams) -> FileText, Read;
    /// A piece of a file as it is, for images and PDFs.
    "files.bytes" FilesBytes(ReadBytesParams) -> FileBytes, Read;
    /// Saves a file, there or not, unless it's another by now than the one that
    /// was read.
    "files.write" FilesWrite(WriteFileParams) -> WriteFileResult, ReadWrite;
    /// Makes an empty file.
    "files.create" FilesCreate(CreateFileParams) -> CreatedFile, ReadWrite;
    /// Makes a folder.
    "files.create_folder" FilesCreateFolder(CreateFileParams) -> CreatedFile, ReadWrite;
    /// Names a file or folder.
    "files.rename" FilesRename(RenameFileParams) -> MoveFileResult, ReadWrite;
    /// Moves a file or folder into another folder.
    "files.move" FilesMove(MoveFileParams) -> MoveFileResult, ReadWrite;
    /// Moves files and folders to the trash of the computer.
    "files.delete" FilesDelete(DeleteFilesParams) -> Empty, ReadWrite;

    /// The files that changed, without their lines.
    "review.files" ReviewGetFiles(ReviewFilesParams) -> ReviewFiles, Read;
    /// What changed in one of them. `not_found` once nothing has.
    "review.file" ReviewGetFile(ReviewFileParams) -> ReviewLines, Read;
    /// Leaves a comment on lines of a file. It waits with the thread's others
    /// until a message takes it along (`SendParams.commentIds`).
    "review.add_comment" ReviewAddComment(AddCommentParams) -> Empty, ReadWrite;
    /// Changes what one says. `not_found` once it was sent or deleted, and
    /// `invalid_params` from a client that only got its beginning (`isCut`).
    "review.edit_comment" ReviewEditComment(EditCommentParams) -> Empty, ReadWrite;
    /// Deletes comments. Nobody is sent them.
    "review.delete_comments" ReviewDeleteComments(DeleteCommentsParams) -> Empty, ReadWrite;
    /// Takes the comments a window kept itself, up to 0.2. Those of threads
    /// that are gone are passed over.
    "review.import_comments" ReviewImportComments(ImportCommentsParams) -> Empty, Local;

    /// The branches there are.
    "git.branches" GitGetBranches(CheckoutPageParams) -> GitBranches, Read;
    /// The project's checkouts.
    "git.worktrees" GitGetWorktrees(CheckoutParams) -> GitWorktrees, Read;
    /// Checks a branch out in the checkout, for every thread there.
    "git.switch" GitSwitch(SwitchBranchParams) -> Empty, ReadWrite;
    /// Makes a worktree of the project's, on a branch.
    "git.create_worktree" GitCreateWorktree(CreateWorktreeParams) -> CreatedWorktree, ReadWrite;
    /// Deletes a worktree, not its branch. Its threads go on in the main
    /// checkout.
    "git.delete_worktree" GitDeleteWorktree(DeleteWorktreeParams) -> Empty, ReadWrite;
    /// Deletes a branch that's checked out nowhere.
    "git.delete_branch" GitDeleteBranch(DeleteBranchParams) -> Empty, ReadWrite;

    /// Adds an Action to a checkout's.
    "actions.create" ActionsCreate(CreateActionParams) -> ActionResult, ReadWrite;
    /// Names it, or has it run another command from its next run on.
    "actions.update" ActionsUpdate(UpdateActionParams) -> Empty, ReadWrite;
    /// Deletes it, and stops it if it runs.
    "actions.delete" ActionsDelete(ActionParams) -> Empty, ReadWrite;
    /// Runs it, unless it runs already.
    "actions.run" ActionsRun(ActionParams) -> ActionResult, ReadWrite;
    /// Stops it, if it runs. What it said stays.
    "actions.stop" ActionsStop(ActionParams) -> Empty, ReadWrite;

    /// Starts a shell. One that was there before AI Leash was last started has
    /// its last screen back, above the new one's.
    "terminals.start" TerminalsStart(StartTerminalParams) -> StartTerminalResult, ReadWrite;
    /// Types into a terminal, whatever runs in it.
    "terminals.write" TerminalsWrite(WriteTerminalParams) -> Empty, ReadWrite;
    /// Has what runs in it draw for another size, for all who see it.
    "terminals.resize" TerminalsResize(ResizeTerminalParams) -> Empty, ReadWrite;
    /// Saves what a shell's terminal is titled, for when it's started again.
    "terminals.set_title" TerminalsSetTitle(SetTerminalTitleParams) -> Empty, ReadWrite;
    /// The user's name for a shell, or none.
    "terminals.set_name" TerminalsSetName(SetTerminalNameParams) -> Empty, ReadWrite;
    /// Ends a shell with all that runs in it. Nothing of it is kept.
    "terminals.close" TerminalsClose(TerminalParams) -> Empty, ReadWrite;
    /// Stops what an agent left running. What it said stays, and the agent is
    /// told who stopped it.
    "terminals.stop" TerminalsStop(TerminalParams) -> Empty, ReadWrite;
    /// Does nothing: the host keeps what a shell shows. Here for a window that
    /// still says.
    "terminals.save_screen" TerminalsSaveScreen(SaveScreenParams) -> Empty, Local;
    /// Does nothing: a shell is kept until it's closed, in whoever's tab it is.
    "terminals.keep" TerminalsKeep(KeepTerminalsParams) -> Empty, Local;

    /// What a thread spent, and what its side threads and sub-agents did.
    "usage.of_thread" UsageOfThread(ThreadParams) -> OwnerUsage, Read;
    /// What every turn in some time spent (Settings > Usage).
    "usage.report" UsageGetReport(UsageReportParams) -> UsageReport, Read;
    /// Has a thread that waits for its usage limit go on by itself once that
    /// resets. Its agent is started for that, if it doesn't run.
    "usage.resume_at_reset" UsageResumeAtReset(ThreadParams) -> Empty, ReadWrite;
    /// The limit is over already, as the user knows: goes on now. So do the
    /// other threads that wait for the same agent's.
    "usage.resume_now" UsageResumeNow(ThreadParams) -> Empty, ReadWrite;
    /// The user goes on themselves, whenever that is.
    "usage.dismiss_limit" UsageDismissLimit(ThreadParams) -> Empty, ReadWrite;
    /// Forgets that a thread hit its limit. For a sub-agent nobody needs any
    /// more.
    "usage.forget_limit" UsageForgetLimit(ThreadParams) -> Empty, ReadWrite;

    /// Changes the computer's preferences.
    "preferences.update" PreferencesUpdate(UpdatePreferencesParams) -> Empty, ReadWrite;
    /// Changes the window's own.
    "device_preferences.update" DevicePreferencesUpdate(UpdateDevicePreferencesParams) -> Empty, Local;

    /// Saves what's in a message box, unless something later is there.
    "drafts.save" DraftsSave(SaveDraftParams) -> SavedDraft, ReadWrite;

    /// Changes Settings > Connectivity.
    "connectivity.update" ConnectivityUpdate(UpdateConnectivityParams) -> Empty, Local;
    /// Lets a phone in, or not. `not_found` once it stopped waiting.
    "connectivity.answer_request" ConnectivityAnswerRequest(AnswerPairRequestParams) -> Empty, Local;
    /// What a phone may do from now on, also while it's connected.
    "connectivity.set_phone_access" ConnectivitySetPhoneAccess(SetPhoneAccessParams) -> Empty, Local;
    /// Forgets a phone, and ends its connection.
    "connectivity.revoke_phone" ConnectivityRevokePhone(PhoneParams) -> Empty, Local;

    /// The threads on screen. While the window has the focus, there are no
    /// notifications about these.
    "window.set_visible_threads" WindowSetVisibleThreads(VisibleThreadsParams) -> Empty, Local;
}

topics! { $
    /// The projects, in the user's order.
    "projects" ProjectsTopic(Empty) -> ProjectList, ProjectsEvent, Read;
    /// The threads: `threads.list` from the start, then each that changes.
    "threads" ThreadsTopic(Empty) -> ThreadList, ThreadsEvent, Read;
    /// What's in a thread, a sub-agent's or a side thread too, as it's
    /// written. An item can be one from before the pages a client has.
    "thread" ThreadTopic(ThreadParams) -> ThreadSnapshot, ThreadEvent, Read;
    /// The message box of a thread, or of a new one: what's picked, what can
    /// be, and what's queued.
    "composer" ComposerTopic(ComposerParams) -> ComposerState, ComposerEvent, Read;
    /// What waits for the user, in any thread.
    "prompts" PromptsTopic(Empty) -> PromptList, PromptsEvent, Read;
    /// The agents a thread can be given.
    "agents" AgentsTopic(Empty) -> AgentList, AgentsEvent, Read;
    /// A project's board. Whether a task's thread runs is with the threads.
    "board" BoardTopic(BoardParams) -> Board, BoardEvent, Read;
    /// How many tasks each project has, by column.
    "boards" BoardsTopic(Empty) -> BoardSummaries, BoardsEvent, Read;
    /// A checkout, and that something in it changed. It's watched for as long
    /// as somebody follows this.
    "checkout" CheckoutTopic(CheckoutRef) -> Checkout, CheckoutEvent, Read;
    /// The comments that wait to be sent to a thread's agent.
    "review_comments" ReviewCommentsTopic(ThreadParams) -> ReviewComments, ReviewCommentsEvent, Read;
    /// A checkout's Actions, and how each one's last run goes.
    "actions" ActionsTopic(CheckoutRef) -> Actions, ActionsEvent, Read;
    /// What's in a terminal: a shell's, an Action's run or one that an agent
    /// left running.
    "terminal" TerminalTopic(FollowTerminalParams) -> TerminalState, TerminalEvent, Read;
    /// The user's shells, on every device.
    "terminals" TerminalsTopic(TerminalsParams) -> TerminalList, TerminalListEvent, Read;
    /// What a thread's agent runs in the background, and its sub-agents.
    "background_terminals" BackgroundTerminalsTopic(ThreadParams) -> BackgroundTerminals, BackgroundTerminalsEvent, Read;
    /// The sub-agents a thread started.
    "sub_agents" SubAgentsTopic(ThreadParams) -> SubAgentList, SubAgentsEvent, Read;
    /// What the agents' accounts have used of their limits, and that a thread
    /// spent something.
    "usage" UsageTopic(Empty) -> UsageState, UsageEvent, Read;
    /// The computer's preferences.
    "preferences" PreferencesTopic(Empty) -> HostPreferences, PreferencesEvent, Read;
    /// What's in a message box and isn't sent yet, as it's saved.
    "draft" DraftTopic(DraftOf) -> DraftState, DraftEvent, ReadWrite;
    /// The files agents show the user, from now on.
    "opened_files" OpenedFilesTopic(Empty) -> Empty, OpenedFilesEvent, Read;
    /// How the agents are set up (Settings > Agents).
    "agent_settings" AgentSettingsTopic(Empty) -> AgentSettings, AgentSettingsEvent, Local;
    /// The preferences of the window.
    "device_preferences" DevicePreferencesTopic(Empty) -> DevicePreferences, DevicePreferencesEvent, Local;
    /// Whether phones may connect, and which do (Settings > Connectivity).
    "connectivity" ConnectivityTopic(Empty) -> Connectivity, ConnectivityEvent, Local;
    /// What the agent programs are told and say, from now on (Settings >
    /// Debug).
    "agent_messages" AgentMessagesTopic(Empty) -> Empty, AgentMessagesEvent, Local;
}

macro_rules! shared_methods {
    ($($method:ident)*) => {
        /// The names of what phones may use, as far as each is allowed to: of
        /// everything that isn't `Local`. They hear them when they connect
        /// (`remote::HostApi`).
        pub fn shared_methods() -> Vec<&'static str> {
            let all = [$(($method::NAME, $method::ACCESS)),*];
            shared(&all)
        }
    };
}
for_each_method!(shared_methods);

macro_rules! shared_topics {
    ($($topic:ident)*) => {
        /// `shared_methods`, of the topics.
        pub fn shared_topics() -> Vec<&'static str> {
            let all = [$(($topic::NAME, $topic::ACCESS)),*];
            shared(&all)
        }
    };
}
for_each_topic!(shared_topics);

fn shared(all: &[(&'static str, Access)]) -> Vec<&'static str> {
    let shared = all.iter().filter(|(_, access)| *access < Access::Local);
    shared.map(|(name, _)| *name).collect()
}
