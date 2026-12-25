//! What this build makes of the messages in `fixtures/`: today's as they are,
//! those of older builds, and what a newer one could send.

use ai_leash_protocol::board::*;
use ai_leash_protocol::compose::*;
use ai_leash_protocol::drafts::*;
use ai_leash_protocol::files::*;
use ai_leash_protocol::git::*;
use ai_leash_protocol::new_thread::*;
use ai_leash_protocol::preferences::*;
use ai_leash_protocol::remote::*;
use ai_leash_protocol::review::*;
use ai_leash_protocol::rpc::*;
use ai_leash_protocol::thread_actions::*;
use ai_leash_protocol::transcript::{
    AgentSwitch, AttachmentKind, Handoff, Plan, PlanApproval, PlanItemStatus, TranscriptEntry,
};
use ai_leash_protocol::usage_limits::*;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn read<T: DeserializeOwned>(fixture: &str) -> Vec<T> {
    let messages: Vec<Value> = serde_json::from_str(fixture).unwrap();
    messages
        .into_iter()
        .map(|m| serde_json::from_value(m.clone()).unwrap_or_else(|e| panic!("{e} in {m}")))
        .collect()
}

/// Reads them all, and writes each again as it was. The `type`s there were.
fn golden<T: DeserializeOwned + Serialize>(fixture: &str) -> HashSet<String> {
    let raw: Vec<Value> = serde_json::from_str(fixture).unwrap();
    for (message, raw) in read::<T>(fixture).iter().zip(&raw) {
        assert_eq!(&serde_json::to_value(message).unwrap(), raw);
    }
    raw.iter()
        .map(|m| m["type"].as_str().unwrap().to_string())
        .collect()
}

const HOST: &str = include_str!("../fixtures/host.json");
const CLIENT: &str = include_str!("../fixtures/client.json");

#[test]
fn every_message_is_in_the_fixtures() {
    // A new message doesn't compile here until it has its name in the list,
    // and then needs its fixture.
    let name = |message: &HostMessage| match message {
        HostMessage::Welcome { .. } => "welcome",
        HostMessage::Access { .. } => "access",
        HostMessage::PairPending { .. } => "pair_pending",
        HostMessage::Refused { .. } => "refused",
        HostMessage::Snapshot { .. } => "snapshot",
        HostMessage::Projects { .. } => "projects",
        HostMessage::Thread { .. } => "thread",
        HostMessage::ThreadRemoved { .. } => "thread_removed",
        HostMessage::DoneThreads { .. } => "done_threads",
        HostMessage::Prompt { .. } => "prompt",
        HostMessage::PromptResolved { .. } => "prompt_resolved",
        HostMessage::TurnFinished { .. } => "turn_finished",
        HostMessage::Response { .. } => "response",
        HostMessage::Event { .. } => "event",
        HostMessage::Unsubscribed { .. } => "unsubscribed",
        HostMessage::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<String> = read(HOST).iter().map(|m| name(m).to_string()).collect();
    assert_eq!(golden::<HostMessage>(HOST), named);
    assert_eq!(named.len(), 15);

    let name = |message: &ClientMessage| match message {
        ClientMessage::Hello(_) => "hello",
        ClientMessage::AnswerPermission { .. } => "answer_permission",
        ClientMessage::AnswerElicitation { .. } => "answer_elicitation",
        ClientMessage::Request(_) => "request",
        ClientMessage::Subscribe { .. } => "subscribe",
        ClientMessage::Unsubscribe { .. } => "unsubscribe",
        ClientMessage::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<String> = read(CLIENT).iter().map(|m| name(m).to_string()).collect();
    assert_eq!(golden::<ClientMessage>(CLIENT), named);
    assert_eq!(named.len(), 6);
}

/// The script both demos (the phone's, the browser's) play.
#[test]
fn the_demo_speaks_the_protocol() {
    const DEMO: &str = include_str!(
        "../../../apps/mobile/src-tauri/plugins/host-link/android/src/main/assets/demo-host.json"
    );
    let script: HashMap<String, Value> = serde_json::from_str(DEMO).unwrap();
    assert!(!script.is_empty());
    for messages in script.into_values() {
        golden::<HostMessage>(&messages.to_string());
    }
}

#[test]
fn todays_handshake_is_what_this_build_offers() {
    let Some(HostMessage::Welcome { offer, .. }) = read(HOST).into_iter().nth(1) else {
        panic!("not the welcome");
    };
    assert_eq!(offer, Offer::ours());
    let Some(ClientMessage::Hello(hello)) = read(CLIENT).into_iter().next() else {
        panic!("not the hello");
    };
    assert_eq!(hello.offer, Offer::ours());
}

#[test]
fn reads_older_builds() {
    let messages: Vec<ClientMessage> = read(include_str!("../fixtures/older/client.json"));
    for message in messages {
        let ClientMessage::Hello(hello) = message else {
            panic!("{message:?}");
        };
        // It says no features, and has those of its time.
        let agreed = Offer::ours().agree(&hello.offer).unwrap();
        assert_eq!(agreed.protocol, 1);
        for feature in ["projects", "thread_counts", "send_to_phones"] {
            assert!(agreed.has(feature), "{feature}");
        }
        for feature in [
            "threads",
            "access",
            "compose",
            "new_thread",
            "thread_actions",
            "usage",
            "board",
            "review",
            "files",
            "git",
            "preferences",
            "drafts",
            "plan_feedback",
        ] {
            assert!(!agreed.has(feature), "{feature}");
        }
    }
    let messages: Vec<HostMessage> = read(include_str!("../fixtures/older/host.json"));
    assert!(!messages.contains(&HostMessage::Unknown));
    assert!(matches!(
        &messages[0],
        HostMessage::Welcome { access: None, .. }
    ));
    assert!(matches!(
        &messages[1],
        HostMessage::Snapshot { projects, threads, .. }
            if projects.is_empty() && threads[0].updated_at == 0
    ));
}

#[test]
fn reads_newer_builds() {
    let messages: Vec<ClientMessage> = read(include_str!("../fixtures/newer/client.json"));
    let [ClientMessage::Hello(hello), ClientMessage::Unknown, ClientMessage::AnswerPermission { approved: true, .. }, ClientMessage::Request(unknown), ClientMessage::Request(request), ClientMessage::Subscribe { topic }] =
        &messages[..]
    else {
        panic!("{messages:?}");
    };
    let agreed = Offer::ours().agree(&hello.offer).unwrap();
    assert_eq!(agreed.protocol, PROTOCOL);
    assert!(agreed.has("thread_counts"));
    assert!(!agreed.has("projects") && !agreed.has("mind_reading"));
    assert_eq!(unknown.method, "threads.dance");
    let params: ThreadsGetParams = serde_json::from_value(request.params.clone()).unwrap();
    assert_eq!(params.thread_id, "t1");
    assert_eq!(Topic::parse(topic), None);

    let messages: Vec<HostMessage> = read(include_str!("../fixtures/newer/host.json"));
    let [HostMessage::Welcome {
        access: Some(first),
        ..
    }, HostMessage::Unknown, HostMessage::Access { access }, HostMessage::Snapshot {
        threads, prompts, ..
    }, HostMessage::TurnFinished { outcome, .. }, HostMessage::Refused { reason, .. }, HostMessage::Response {
        result: Some(result),
        ..
    }, HostMessage::Response {
        error: Some(error), ..
    }, HostMessage::Event { payload, .. }, HostMessage::Event { .. }, HostMessage::Unsubscribed { .. }, HostMessage::Response {
        result: Some(history),
        ..
    }, HostMessage::Response {
        result: Some(related),
        ..
    }, HostMessage::Event { payload: plan, .. }, HostMessage::Event {
        payload: switch, ..
    }, HostMessage::Response {
        result: Some(options),
        ..
    }, HostMessage::Event { payload: mood, .. }, HostMessage::Response {
        result: Some(board),
        ..
    }, HostMessage::Event { payload: cheer, .. }, HostMessage::Response {
        result: Some(review),
        ..
    }, HostMessage::Event {
        payload: applause, ..
    }, HostMessage::Response {
        result: Some(files),
        ..
    }, HostMessage::Event {
        payload: dictated, ..
    }, HostMessage::Response {
        result: Some(preferences),
        ..
    }] = &messages[..]
    else {
        panic!("{messages:?}");
    };
    assert_eq!(first.level, AccessLevel::ReadWrite);
    assert_eq!(access.level, AccessLevel::Unknown);
    assert_eq!(threads[0].state, ThreadState::Unknown);
    assert_eq!(threads[1].waiting_for, Some(PromptKind::Unknown));
    assert_eq!(prompts[0].kind, PromptKind::Unknown);
    assert_eq!((prompts[0].id(), prompts[0].thread_id()), ("r1", "t1"));
    assert_eq!(*outcome, Outcome::Unknown);
    assert_eq!(*reason, RefusedReason::Unknown);
    let result: ThreadsGetResult = serde_json::from_value(result.clone()).unwrap();
    assert_eq!(result.thread.state, ThreadState::Unknown);
    assert_eq!(error.code, ErrorCode::Unknown);
    let event: ThreadTopicEvent = serde_json::from_value(payload.clone()).unwrap();
    assert_eq!(event, ThreadTopicEvent::Unknown);

    let history: ThreadsHistoryResult = serde_json::from_value(history.clone()).unwrap();
    assert_eq!(history.before, Some(1));
    let entries: Vec<_> = history.items.iter().map(|item| &item.entry).collect();
    let [TranscriptEntry::Unknown, TranscriptEntry::User { message, .. }, TranscriptEntry::Tool { call, .. }, TranscriptEntry::Plan(unknown), TranscriptEntry::Plan(todo), TranscriptEntry::Plan(written), TranscriptEntry::AgentSwitch(switched)] =
        &entries[..]
    else {
        panic!("{entries:?}");
    };
    assert_eq!(message.attachments[0].kind, AttachmentKind::Unknown);
    assert_eq!(call.name, "dance");
    assert_eq!(unknown.plan, Some(Plan::Unknown));
    assert!(matches!(
        &todo.plan,
        Some(Plan::Items { items }) if items[0].status == PlanItemStatus::Unknown
    ));
    assert!(matches!(
        &written.plan,
        Some(Plan::Text {
            approval: Some(PlanApproval::Unknown),
            ..
        })
    ));
    assert_eq!(switched.handoff, Some(Handoff::Unknown));
    let related: ThreadsRelatedResult = serde_json::from_value(related.clone()).unwrap();
    assert_eq!(related.sub_agents[0].state, SubAgentState::Unknown);
    let event = |payload: &Value| serde_json::from_value(payload.clone()).unwrap();
    assert!(matches!(event(plan), ThreadTopicEvent::Plan(p) if p.plan == Some(Plan::Unknown)));
    assert!(matches!(
        event(switch),
        ThreadTopicEvent::AgentSwitch(AgentSwitch {
            handoff: Some(Handoff::Unknown),
            ..
        })
    ));
    let options: ComposeOptionsResult = serde_json::from_value(options.clone()).unwrap();
    assert_eq!(options.permission, Some(PermissionLevel::Unknown));
    let event: ComposeTopicEvent = serde_json::from_value(mood.clone()).unwrap();
    assert_eq!(event, ComposeTopicEvent::Unknown);
    let board: BoardGetResult = serde_json::from_value(board.clone()).unwrap();
    let task = &board.tasks[0];
    assert_eq!(
        (task.status, task.priority, task.size),
        (
            TaskStatus::Unknown,
            TaskPriority::Unknown,
            Some(TaskSize::Unknown)
        )
    );
    let event: BoardTopicEvent = serde_json::from_value(cheer.clone()).unwrap();
    assert_eq!(event, BoardTopicEvent::Unknown);
    let review: ReviewFilesResult = serde_json::from_value(review.clone()).unwrap();
    let file = &review.files[0];
    assert_eq!(
        (file.change, file.staging),
        (FileChange::Unknown, Some(FileStaging::Unknown))
    );
    let event: ReviewTopicEvent = serde_json::from_value(applause.clone()).unwrap();
    assert_eq!(event, ReviewTopicEvent::Unknown);
    let changes: FilesChangesResult = serde_json::from_value(files.clone()).unwrap();
    assert_eq!(changes.files[0].change, Some(FileChange::Unknown));
    let event: DraftsTopicEvent = serde_json::from_value(dictated.clone()).unwrap();
    assert_eq!(event, DraftsTopicEvent::Unknown);
    let now: PreferencesResult = serde_json::from_value(preferences.clone()).unwrap();
    assert_eq!(now.side_threads.permission, PermissionLevel::Unknown);
    // As a desktop from before phones were told answers.
    assert_eq!(now.sends, None);
}

/// Clearing a field isn't leaving it alone.
#[test]
fn a_task_can_lose_its_size_and_epic() {
    let read = |json: Value| serde_json::from_value::<BoardUpdateTaskParams>(json).unwrap();
    let left = read(json!({ "taskId": "k" }));
    assert_eq!((left.size, left.epic_id), (None, None));
    let cleared = read(json!({ "taskId": "k", "size": null, "epicId": null }));
    assert_eq!((cleared.size, cleared.epic_id), (Some(None), Some(None)));
    let set = read(json!({ "taskId": "k", "size": "xl", "epicId": "e" }));
    assert_eq!(set.size, Some(Some(TaskSize::Xl)));
    assert_eq!(set.epic_id, Some(Some("e".into())));
}

/// What the fixtures ask for and are told is what the methods and topics
/// take and give.
#[test]
fn requests_and_topics_have_the_shapes_they_say() {
    fn same<T: DeserializeOwned + Serialize>(json: &Value) {
        let read: T = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(&serde_json::to_value(read).unwrap(), json);
    }
    type Check = fn(&Value);
    /// What goes in and comes out of each method.
    const METHODS: &[(&str, Check, Check)] = &[
        (
            method::THREADS_GET,
            same::<ThreadsGetParams>,
            same::<ThreadsGetResult>,
        ),
        (
            method::THREADS_HISTORY,
            same::<ThreadsHistoryParams>,
            same::<ThreadsHistoryResult>,
        ),
        (
            method::THREADS_STATUS,
            same::<ThreadsStatusParams>,
            same::<ThreadsStatusResult>,
        ),
        (
            method::THREADS_RELATED,
            same::<ThreadsRelatedParams>,
            same::<ThreadsRelatedResult>,
        ),
        (
            method::THREADS_DONE,
            same::<ThreadsDoneParams>,
            same::<ThreadsDoneResult>,
        ),
        (
            method::COMPOSE_SEND,
            same::<ComposeSendParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_STOP,
            same::<ComposeThreadParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_RETRY,
            same::<ComposeThreadParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_RUN_COMMAND,
            same::<ComposeRunCommandParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_CLEAR,
            same::<ComposeThreadParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_COMPACT,
            same::<ComposeThreadParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_QUEUE,
            same::<ComposeThreadParams>,
            same::<ComposeQueueResult>,
        ),
        (
            method::COMPOSE_QUEUE_EDIT,
            same::<ComposeQueueEditParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_QUEUE_REMOVE,
            same::<ComposeQueueItemParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_QUEUE_MOVE,
            same::<ComposeQueueMoveParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_QUEUE_SEND_NOW,
            same::<ComposeQueueItemParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_OPTIONS,
            same::<ComposeOptionsParams>,
            same::<ComposeOptionsResult>,
        ),
        (
            method::COMPOSE_MODELS,
            same::<ComposeThreadParams>,
            same::<ComposeModelsResult>,
        ),
        (
            method::COMPOSE_PICK,
            same::<ComposePickParams>,
            same::<ComposeOptionsResult>,
        ),
        (
            method::COMPOSE_FILES,
            same::<ComposeFilesParams>,
            same::<ComposeFilesResult>,
        ),
        (
            method::COMPOSE_THREADS,
            same::<ComposeThreadParams>,
            same::<ComposeThreadsResult>,
        ),
        (
            method::COMPOSE_UPLOAD_START,
            same::<ComposeUploadStartParams>,
            same::<ComposeUploadStartResult>,
        ),
        (
            method::COMPOSE_UPLOAD_PIECE,
            same::<ComposeUploadPieceParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_UPLOAD_FINISH,
            same::<ComposeUploadFinishParams>,
            same::<ComposeUploadFinishResult>,
        ),
        (
            method::COMPOSE_UPLOAD_DISCARD,
            same::<ComposeUploadDiscardParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_NEW_SESSION,
            same::<ComposeThreadParams>,
            same::<ComposeDone>,
        ),
        (
            method::COMPOSE_SEES_IMAGES,
            same::<ComposeThreadParams>,
            same::<ComposeSeesImagesResult>,
        ),
        (
            method::NEW_THREAD_PROJECTS,
            |params| assert_eq!(params, &json!({})),
            same::<NewThreadProjectsResult>,
        ),
        (
            method::NEW_THREAD_OPTIONS,
            same::<NewThreadOptionsParams>,
            same::<ComposeOptionsResult>,
        ),
        (
            method::NEW_THREAD_MODELS,
            |params| assert_eq!(params, &json!({})),
            same::<ComposeModelsResult>,
        ),
        (
            method::NEW_THREAD_CHECKOUTS,
            same::<NewThreadProjectParams>,
            same::<NewThreadCheckoutsResult>,
        ),
        (
            method::NEW_THREAD_STARTS_WITH,
            same::<NewThreadCheckoutParams>,
            same::<NewThreadStartsWithResult>,
        ),
        (
            method::NEW_THREAD_FILES,
            same::<NewThreadFilesParams>,
            same::<ComposeFilesResult>,
        ),
        (
            method::NEW_THREAD_THREADS,
            same::<NewThreadProjectParams>,
            same::<ComposeThreadsResult>,
        ),
        (
            method::NEW_THREAD_START,
            same::<NewThreadStartParams>,
            same::<NewThreadStartResult>,
        ),
        (
            method::THREAD_ACTIONS_RENAME,
            same::<ThreadRenameParams>,
            same::<ThreadActionDone>,
        ),
        (
            method::THREAD_ACTIONS_SET_DONE,
            same::<ThreadSetDoneParams>,
            same::<ThreadSetDoneResult>,
        ),
        (
            method::THREAD_ACTIONS_DELETE,
            same::<ThreadActionParams>,
            same::<ThreadActionDone>,
        ),
        (
            method::THREAD_ACTIONS_OPEN_SIDE_THREAD,
            same::<OpenSideThreadParams>,
            same::<OpenSideThreadResult>,
        ),
        (
            method::THREAD_ACTIONS_DELETE_SUB_AGENT,
            same::<ThreadActionParams>,
            same::<ThreadActionDone>,
        ),
        (
            method::THREAD_ACTIONS_STOP_TERMINAL,
            same::<StopTerminalParams>,
            same::<ThreadActionDone>,
        ),
        (
            method::USAGE_QUOTA,
            |params| assert_eq!(params, &json!({})),
            same::<UsageQuotaResult>,
        ),
        (
            method::USAGE_RESUME_AT_RESET,
            same::<UsageThreadParams>,
            same::<UsageDone>,
        ),
        (
            method::USAGE_RESUME_NOW,
            same::<UsageThreadParams>,
            same::<UsageDone>,
        ),
        (
            method::USAGE_DISMISS_LIMIT,
            same::<UsageThreadParams>,
            same::<UsageDone>,
        ),
        (
            method::USAGE_FORGET_LIMIT,
            same::<UsageThreadParams>,
            same::<UsageDone>,
        ),
        (
            method::BOARD_GET,
            same::<BoardGetParams>,
            same::<BoardGetResult>,
        ),
        (
            method::BOARD_SUMMARIES,
            |params| assert_eq!(params, &json!({})),
            same::<BoardSummariesResult>,
        ),
        (
            method::BOARD_TASK,
            same::<BoardTaskParams>,
            same::<BoardTaskResult>,
        ),
        (
            method::BOARD_OPTIONS,
            same::<BoardOptionsParams>,
            same::<ComposeOptionsResult>,
        ),
        (
            method::BOARD_OPEN_THREAD,
            same::<BoardProjectParams>,
            same::<BoardOpenThreadResult>,
        ),
        (
            method::BOARD_CREATE_TASK,
            same::<BoardCreateTaskParams>,
            same::<BoardCreateTaskResult>,
        ),
        (
            method::BOARD_UPDATE_TASK,
            same::<BoardUpdateTaskParams>,
            same::<BoardDone>,
        ),
        (
            method::BOARD_MOVE_TASK,
            same::<BoardMoveTaskParams>,
            same::<BoardDone>,
        ),
        (
            method::BOARD_DELETE_TASK,
            same::<BoardTaskParams>,
            same::<BoardDone>,
        ),
        (
            method::BOARD_START_TASK,
            same::<BoardStartTaskParams>,
            same::<BoardStartTaskResult>,
        ),
        (
            method::BOARD_FINISH_TASK,
            same::<BoardFinishTaskParams>,
            same::<BoardFinishTaskResult>,
        ),
        (
            method::BOARD_CREATE_EPIC,
            same::<BoardCreateEpicParams>,
            same::<BoardCreateEpicResult>,
        ),
        (
            method::BOARD_UPDATE_EPIC,
            same::<BoardUpdateEpicParams>,
            same::<BoardDone>,
        ),
        (
            method::BOARD_DELETE_EPIC,
            same::<BoardEpicParams>,
            same::<BoardDone>,
        ),
        (
            method::BOARD_REMOVE_PROJECT,
            same::<BoardProjectParams>,
            same::<BoardDone>,
        ),
        (
            method::REVIEW_FILES,
            same::<ReviewFilesParams>,
            same::<ReviewFilesResult>,
        ),
        (
            method::REVIEW_FILE,
            same::<ReviewFileParams>,
            same::<ReviewFileResult>,
        ),
        (
            method::REVIEW_COMMENTS,
            same::<ReviewCommentsParams>,
            same::<ReviewCommentsResult>,
        ),
        (
            method::REVIEW_ADD_COMMENT,
            same::<ReviewAddCommentParams>,
            same::<ReviewDone>,
        ),
        (
            method::REVIEW_EDIT_COMMENT,
            same::<ReviewEditCommentParams>,
            same::<ReviewDone>,
        ),
        (
            method::REVIEW_DELETE_COMMENTS,
            same::<ReviewDeleteCommentsParams>,
            same::<ReviewDone>,
        ),
        (
            method::REVIEW_SEND,
            same::<ReviewSendParams>,
            same::<ReviewDone>,
        ),
        (
            method::FILES_LIST,
            same::<FilesListParams>,
            same::<FilesListResult>,
        ),
        (
            method::FILES_SEARCH,
            same::<FilesSearchParams>,
            same::<FilesSearchResult>,
        ),
        (
            method::FILES_CHANGES,
            same::<FilesChangesParams>,
            same::<FilesChangesResult>,
        ),
        (
            method::FILES_TEXT,
            same::<FilesTextParams>,
            same::<FilesTextResult>,
        ),
        (
            method::FILES_BYTES,
            same::<FilesBytesParams>,
            same::<FilesBytesResult>,
        ),
        (
            method::GIT_BRANCHES,
            same::<GitBranchesParams>,
            same::<GitBranchesResult>,
        ),
        (
            method::GIT_WORKTREES,
            same::<GitWorktreesParams>,
            same::<GitWorktreesResult>,
        ),
        (method::GIT_SWITCH, same::<GitSwitchParams>, same::<GitDone>),
        (
            method::GIT_CREATE_WORKTREE,
            same::<GitCreateWorktreeParams>,
            same::<GitCreateWorktreeResult>,
        ),
        (
            method::GIT_DELETE_WORKTREE,
            same::<GitDeleteWorktreeParams>,
            same::<GitDone>,
        ),
        (
            method::GIT_DELETE_BRANCH,
            same::<GitDeleteBranchParams>,
            same::<GitDone>,
        ),
        (
            method::PREFERENCES_GET,
            same::<Value>,
            same::<PreferencesResult>,
        ),
        (
            method::PREFERENCES_SET,
            same::<PreferencesSetParams>,
            same::<PreferencesResult>,
        ),
        (
            method::DRAFTS_GET,
            same::<DraftsGetParams>,
            same::<DraftsGetResult>,
        ),
        (
            method::DRAFTS_SET,
            same::<DraftsSetParams>,
            same::<DraftsSetResult>,
        ),
    ];
    // By the request's id, how its result reads.
    let mut asked = HashMap::new();
    let mut named = HashSet::new();
    let mut topics = Vec::new();
    for message in read::<ClientMessage>(CLIENT) {
        match message {
            ClientMessage::Request(request) => {
                assert!(FEATURES.contains(&feature_of(&request.method)));
                let method = METHODS.iter().find(|(name, ..)| *name == request.method);
                let (name, params, result) = method.expect("a method in the list");
                params(&request.params);
                named.insert(*name);
                asked.insert(request.id, result);
            }
            ClientMessage::Subscribe { topic } => {
                let topic = Topic::parse(&topic).unwrap();
                assert!(FEATURES.contains(&topic.feature()));
                topics.push(topic);
            }
            _ => {}
        }
    }
    assert_eq!(named.len(), METHODS.len());
    let t1 = || "t1".to_string();
    let board = Topic::Board("p1".into());
    let of_t1 = [Topic::Thread, Topic::Compose, Topic::Review].map(|of| of(t1()));
    let [thread, compose, review] = of_t1;
    let drafts = [
        DraftPlace::Thread(t1()),
        DraftPlace::Project("p1".into()),
        DraftPlace::NoProject,
    ];
    let [of_thread, of_project, of_none] = drafts.map(Topic::Drafts);
    let all = [
        thread, compose, board, review, of_thread, of_project, of_none,
    ];
    assert_eq!(topics, all);
    for message in read::<HostMessage>(HOST) {
        match &message {
            HostMessage::Response { id, result, error } => {
                assert!(result.is_some() != error.is_some());
                if let Some(result) = result {
                    asked.remove(id).expect("an answer to a request")(result);
                }
            }
            HostMessage::Event { topic, payload } => match Topic::parse(topic).unwrap() {
                Topic::Thread(_) => same::<ThreadTopicEvent>(payload),
                Topic::Compose(_) => same::<ComposeTopicEvent>(payload),
                Topic::Board(_) => same::<BoardTopicEvent>(payload),
                Topic::Review(_) => same::<ReviewTopicEvent>(payload),
                Topic::Drafts(_) => same::<DraftsTopicEvent>(payload),
            },
            _ => continue,
        }
        // The phone's Kotlin tells these by how they begin, unread.
        let text = serde_json::to_string(&message).unwrap();
        assert!(text.starts_with(r#"{"type":""#), "{text}");
    }
    assert!(asked.is_empty(), "each has its answer");
    for topic in [
        "",
        "thread",
        "thread:",
        "threads:t1",
        "compose:",
        "board:",
        "review:",
        "drafts:",
        "drafts:thread:",
        "drafts:t1",
        "drafts:task:k1",
    ] {
        assert_eq!(Topic::parse(topic), None, "{topic}");
    }
}

/// Each kind there is, in a thread's history and among its events.
#[test]
fn a_transcript_is_whole_in_the_fixtures() {
    // As in `every_message_is_in_the_fixtures`.
    let name = |entry: &TranscriptEntry| match entry {
        TranscriptEntry::User { .. } => "user",
        TranscriptEntry::Reply { .. } => "reply",
        TranscriptEntry::Thinking { .. } => "thinking",
        TranscriptEntry::Tool { .. } => "tool",
        TranscriptEntry::Note(_) => "note",
        TranscriptEntry::Status { .. } => "status",
        TranscriptEntry::Plan(_) => "plan",
        TranscriptEntry::TurnStart { .. } => "turn_start",
        TranscriptEntry::Compaction(_) => "compaction",
        TranscriptEntry::AgentSwitch(_) => "agent_switch",
        TranscriptEntry::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<&str> = read::<HostMessage>(HOST)
        .into_iter()
        .filter_map(|message| match message {
            HostMessage::Response { result, .. } => serde_json::from_value(result?).ok(),
            _ => None,
        })
        .flat_map(|history: ThreadsHistoryResult| history.items)
        .map(|item| name(&item.entry))
        .collect();
    assert_eq!(named.len(), 10);

    let name = |event: &ThreadTopicEvent| match event {
        ThreadTopicEvent::Thread { .. } => "thread",
        ThreadTopicEvent::User(_) => "user",
        ThreadTopicEvent::Text { .. } => "text",
        ThreadTopicEvent::Thinking { .. } => "thinking",
        ThreadTopicEvent::MessageBreak => "message_break",
        ThreadTopicEvent::Status { .. } => "status",
        ThreadTopicEvent::Attachment { .. } => "attachment",
        ThreadTopicEvent::ToolCall { .. } => "tool_call",
        ThreadTopicEvent::ToolUpdate { .. } => "tool_update",
        ThreadTopicEvent::ToolOutput { .. } => "tool_output",
        ThreadTopicEvent::ToolResult { .. } => "tool_result",
        ThreadTopicEvent::SubAgentStart { .. } => "sub_agent_start",
        ThreadTopicEvent::Note(_) => "note",
        ThreadTopicEvent::Plan(_) => "plan",
        ThreadTopicEvent::TurnStart => "turn_start",
        ThreadTopicEvent::TurnReport { .. } => "turn_report",
        ThreadTopicEvent::Compaction(_) => "compaction",
        ThreadTopicEvent::AgentSwitch(_) => "agent_switch",
        ThreadTopicEvent::Usage { .. } => "usage",
        ThreadTopicEvent::RateLimit { .. } => "rate_limit",
        ThreadTopicEvent::Done => "done",
        ThreadTopicEvent::Error { .. } => "error",
        ThreadTopicEvent::HistoryChanged => "history_changed",
        ThreadTopicEvent::SessionLost { .. } => "session_lost",
        ThreadTopicEvent::HistoryHidden { .. } => "history_hidden",
        ThreadTopicEvent::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<&str> = read::<HostMessage>(HOST)
        .into_iter()
        .filter_map(|message| match message {
            HostMessage::Event { topic, payload } if topic == "thread:t1" => {
                Some(name(&serde_json::from_value(payload).unwrap()))
            }
            _ => None,
        })
        .collect();
    assert_eq!(named.len(), 25);

    let name = |event: &ComposeTopicEvent| match event {
        ComposeTopicEvent::Queue { .. } => "queue",
        ComposeTopicEvent::OptionsChanged => "options_changed",
        ComposeTopicEvent::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<&str> = read::<HostMessage>(HOST)
        .into_iter()
        .filter_map(|message| match message {
            HostMessage::Event { topic, payload } if topic == "compose:t1" => {
                Some(name(&serde_json::from_value(payload).unwrap()))
            }
            _ => None,
        })
        .collect();
    assert_eq!(named.len(), 2);
}

#[test]
fn agrees_on_the_newest_version_both_speak() {
    let speaks = |min, max| Offer {
        protocol: max,
        min_protocol: Some(min),
        features: Some(vec![]),
    };
    let agree = |ours: Offer, theirs| ours.agree(&theirs).map(|a| a.protocol);
    assert_eq!(agree(speaks(1, 3), speaks(2, 5)), Ok(3));
    assert_eq!(agree(speaks(2, 5), speaks(1, 3)), Ok(3));
    assert_eq!(agree(speaks(3, 4), speaks(1, 2)), Err(TooOld::Them));
    assert_eq!(agree(speaks(1, 2), speaks(3, 4)), Err(TooOld::Us));
    // One that names a single version speaks only that.
    let single = Offer {
        min_protocol: None,
        ..speaks(1, 2)
    };
    assert_eq!(agree(speaks(1, 1), single), Err(TooOld::Us));
}

#[test]
fn a_phone_gets_only_the_features_it_lists() {
    let with = |features: &[&str]| {
        let theirs = Offer {
            features: Some(features.iter().map(|f| f.to_string()).collect()),
            ..Offer::ours()
        };
        let agreed = Offer::ours().agree(&theirs).unwrap();
        read::<HostMessage>(HOST)
            .into_iter()
            .filter_map(|m| m.limited_to(&agreed))
            .map(|m| serde_json::to_value(m).unwrap())
            .collect::<Vec<_>>()
    };
    let all: Vec<Value> = serde_json::from_str(HOST).unwrap();
    assert_eq!(with(FEATURES), all);

    let mut none = with(&[]);
    // `projects`, `access` and `done_threads`.
    assert_eq!(none.len(), all.len() - 3);
    // Such a phone can't have asked for anything.
    none.retain(|m| m["type"] != "response" && m["type"] != "event");
    let text = json!(none).to_string();
    for field in [
        "\"projects\":",
        "isBoard",
        "isDone",
        "\"done\":",
        "runningSubAgents",
        "waitingFor",
        "\"access\":",
    ] {
        assert!(!text.contains(field), "{field}");
    }
    // The threads themselves still come.
    assert_eq!(none[2]["threads"][0]["projectName"], "studio");
}

#[test]
fn a_sub_agents_prompt_shows_under_its_owner() {
    let prompt = |request| RemotePrompt {
        kind: PromptKind::Permission,
        request,
    };
    let sub = json!({ "id": "r", "threadId": "sub", "ownerThreadId": "main" });
    assert_eq!(prompt(sub).thread_id(), "main");
    let own = json!({ "id": "r", "threadId": "main", "ownerThreadId": null });
    assert_eq!(prompt(own).thread_id(), "main");
}
