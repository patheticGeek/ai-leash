//! Standing guidance, delivered without the user having to ask for it:
//! folded into the native agent's system prompt
//! (`context::build_system_prompt`) and returned as the `instructions` of
//! the MCP bridge's `initialize` response for ACP agents
//! (`mcp_bridge::client`). One builder, `guidance`, makes it for both from
//! a `ThreadContext`, in four parts: what AI Leash is, what this thread is
//! ("This thread", stated as facts for its kind), the tool rules, then a
//! pointer per built-in guide (`guides`), which hold the long specs. Tool
//! descriptions say what a tool does; this says when to pick it, and how
//! tools chain together — the part a model won't work out from a flat
//! list of schemas.

use super::guides;
use crate::thread_context::{BackendKind, ThreadContext, ThreadKind};

/// The whole guidance for one thread. Sub-agents aren't told about
/// `spawn_sub_agent`, which they don't get.
pub fn guidance(ctx: &ThreadContext) -> String {
    let mut out = String::from("# AI Leash\n\n");
    out.push_str(&intro(ctx));
    out.push_str("\n\n# This thread\n\n");
    out.push_str(&this_thread(ctx));
    out.push_str("\n\n# Using your tools\n\n");
    out.push_str(&tool_rules(ctx).join("\n"));
    out.push_str("\n\n# Guides\n\n");
    out.push_str(&guide_pointers());
    out
}

/// How every agent should end a turn, in `tool_rules` and
/// `first_prompt_block` alike. Agents differ here: Copilot CLI's own prompt
/// says "no recap", and its autopilot mode often ends a turn on
/// "Acknowledged." — a thread (and the board's turn-end update, which quotes
/// the last reply) needs the summary.
const WRAP_UP: &str =
    "- **Wrap up.** End a turn that did work with a short summary: what you did and what's left.";

/// `WRAP_UP` for a task thread the project thread started: its report to the
/// project thread is the summary, so its own reply ends in one line. The
/// general rule would have it write a second summary right after.
const WRAP_UP_REPORTED: &str = "- **Wrap up.** When you finish, the report you send the project thread is your summary: end your own reply with one line saying you sent it. Other turns: a short summary of what you did.";

/// The wrap-up rule for `ctx`.
fn wrap_up(ctx: &ThreadContext) -> &'static str {
    match ctx.kind {
        ThreadKind::Task {
            started_by_project: true,
            ..
        } => WRAP_UP_REPORTED,
        _ => WRAP_UP,
    }
}

/// Markdown tables and long runs of numbers read badly in the thread, so
/// every thread the user reads is nudged to put just that part of a reply in
/// a ```ui block. Not the whole reply: the rest stays Markdown.
const RICH_REPLIES: &str = "- **Rich replies.** Where part of a reply is data (a table, figures, a status overview), show just that part as a ```ui block (`rich-replies` guide) instead of a Markdown table, never the whole reply.";

/// What's left behind outlives the thread otherwise: finishing a task removes
/// only its own worktree.
const CLEAN_UP: &str = "- **Clean up.** When you make something that has to go later (extra worktrees, temp files, database changes, services), call `set_needs_cleanup` with true, and with false once nothing is left. While true, the user is asked before this thread is done.";

/// For a sub-agent or a side thread, which only sets it for its thread.
const CLEAN_UP_AFTER: &str = "- **Clean up.** Remove what you make on the way (extra worktrees, temp files, database changes, services). If something has to stay for now, call `set_needs_cleanup` with true, which tells the thread you belong to, and say in your final reply what you left and where.";

const SWITCH: &str = "- **Worktrees.** `switch_worktree` moves this thread to another branch's worktree, or a new one.";

/// Opens `first_prompt_block`, so a title built from the prompt can be cut there.
pub const FIRST_PROMPT_MARKER: &str = "[AI Leash";

/// The "This thread" block sent ahead of the first `session/prompt` of each
/// ACP connection (`acp::process::FirstPromptContext`), for agents that clip
/// or ignore the bridge's `instructions`: the same `this_thread` facts plus a
/// `WRAP_UP` rule, a line on cleaning up and a one-line `read_guide` pointer. Kept short — it rides along with the
/// user's own first message.
pub fn first_prompt_block(ctx: &ThreadContext) -> String {
    let clean_up = if ctx.can_need_cleanup() {
        format!("\n{CLEAN_UP_LINE}")
    } else {
        String::new()
    };
    format!(
        "{FIRST_PROMPT_MARKER}, the harness running this thread, adds this context to your first message. It is not from the user.]\n\n# This thread\n\n{}\n\n{}{clean_up}\n\n{}\n\n{BACKGROUND_LINE}",
        this_thread(ctx),
        wrap_up(ctx),
        guide_line(),
    )
}

/// `CLEAN_UP` and `CLEAN_UP_AFTER` in one short line, true of either.
const CLEAN_UP_LINE: &str = "- **Clean up.** When you make something that has to go later (extra worktrees, temp files, test data), call `set_needs_cleanup` with true right away.";

/// The background-terminal rule, repeated in the first message: agents
/// with a shell of their own (Claude Code's `run_in_background`) follow
/// their prompt over the MCP instructions.
const BACKGROUND_LINE: &str = "Start anything long-running (a server, watcher, long build or test run) with AI Leash's `shell` tool and `background: true`, not your own shell's background mode, `&` or `nohup`: only then can the user see and stop it. You're told when it ends; don't poll.";

/// One line naming every built-in guide's topic, for `first_prompt_block`.
fn guide_line() -> String {
    let topics: Vec<String> = guides::GUIDES
        .iter()
        .map(|g| format!("`{}`", g.name))
        .collect();
    format!(
        "Before using one of this thread's features, call `read_guide` with its topic: {}.",
        topics.join(", ")
    )
}

/// (d) One line per built-in guide (`guides::GUIDES`): the long specs live
/// there, behind `read_guide`. The list has to be here, in the always-seen
/// text, not only in the tool's schema — Claude Code defers MCP tool
/// schemas until it goes looking for a tool.
fn guide_pointers() -> String {
    let mut out = String::from("Call `read_guide` with the topic first:\n");
    for g in guides::GUIDES {
        out.push_str(&format!("\n- `{}`: {}", g.name, g.when));
    }
    out
}

/// (a) What AI Leash is, and why to act through its tools.
fn intro(ctx: &ThreadContext) -> String {
    let lead = "You are running inside AI Leash, an agentic harness. ";
    let sub = ctx.allows_sub_agents();
    match ctx.backend {
        BackendKind::Native => format!(
            "{lead}The user follows your work through the harness's UI, which renders every tool call you make: file edits as reviewable diffs, commands as tool entries in the thread, background terminals above the message box{}{}. Work done any other way is invisible to them. So act through your tools rather than describing what you would do or asking the user to do it themselves, and don't wait to be told to use them.",
            if ctx.has_project() { ", Actions in the Actions tab" } else { "" },
            if sub { ", sub-agents in the Sub-agents tab" } else { "" },
        ),
        BackendKind::Acp if !ctx.has_project() => format!(
            "{lead}The user sees your work in its UI, which only shows what goes through the AI Leash tools below: background terminals above the message box, {}memory in AI Leash's memory. Prefer them to your built-in equivalents (background processes, {}memory files) so the user can see and manage the work, and use them unasked.",
            if sub { "sub-agents in the Sub-agents tab, " } else { "" },
            if sub { "sub-agents, " } else { "" },
        ),
        BackendKind::Acp => format!(
            "{lead}The user sees your work in its UI, which only shows what goes through the AI Leash tools below: background terminals above the message box, Actions in the Actions tab, {}memory in the project's memory. Prefer them to your built-in equivalents (background processes, {}memory files) so the user can see and manage the work, and use them unasked.",
            if sub { "sub-agents in the Sub-agents tab, " } else { "" },
            if sub { "sub-agents, " } else { "" },
        ),
    }
}

/// (b) What this thread is for, as facts — only its own kind's.
fn this_thread(ctx: &ThreadContext) -> String {
    let project = format!("**{}** (`{}`)", ctx.project_name, ctx.project_root);
    // Where a sub-agent or side thread is: in its thread's project, or in none.
    let in_project = if ctx.has_project() {
        format!("in {project}")
    } else {
        "outside any project".to_string()
    };
    let in_worktree = ctx.in_worktree;
    let shared_checkout = if ctx.elsewhere && matches!(ctx.kind, ThreadKind::SubAgent { .. }) {
        if in_worktree {
            "another worktree of the project than that thread's checkout"
        } else {
            "the project's main checkout, while that thread is in a worktree"
        }
    } else if in_worktree {
        "that thread's own worktree"
    } else if ctx.has_project() {
        "the project's main checkout"
    } else {
        "the user's home folder"
    };
    match &ctx.kind {
        ThreadKind::Project => format!(
            "This is the project thread of {project}, shown beside its board. Here you plan and delegate; task threads do the work. Do as little yourself as you can.\n\n\
             - **Delegate by default.** Any change, and any digging beyond a quick look, becomes a task: `create_tasks`, `start_task`, then `send_message` to its number (`\"Task 12\"`) to follow up. Look only enough to scope it: what, where, and how to tell it's done.\n\
             - **Don't edit files, run builds or tests, or commit here** (you share the main checkout with the user) unless the user asks.\n\
             - Task threads you start report back here with `send_message`; nothing else reaches you. The user reviews and merges each task's work."
        ),
        ThreadKind::Task {
            name,
            title,
            started_by_project,
        } => {
            // Only a worktree is this task's own: in the main checkout the
            // branch is whatever the user has checked out.
            let place = if ctx.elsewhere {
                "in a worktree you switched to, whose branch may be other work's too"
            } else if in_worktree {
                "in this task's own worktree, on its own branch; commit your work there"
            } else {
                "in the project's main checkout"
            };
            // Only a task the project thread started reports back to it; one
            // the user started is theirs to follow here.
            let report = if *started_by_project {
                "then report to the project thread with `send_message` to `\"project\"`: what changed, how you checked it, what's left"
            } else {
                "and summarise what you changed and anything left for the reviewer"
            };
            format!(
                "This is the thread of {name}, *{title}*, on the board of {project}. You work {place}.\n\n\
                 - Keep its description current with `update_task`. When you're done, set its status to `review` (not `done`, unless the user asks: they merge it first) {report}.\n\
                 - Blocked or need a decision: `send_message` to `\"project\"`. Other tasks only get links or dependency notes from you, unless you're asked to do one here: `link_tasks` it. Work outside this task's scope goes on the board (`create_tasks`)."
            )
        }
        ThreadKind::SubAgent { .. } => format!(
            "You are a sub-agent: a job for the thread that spawned you, {in_project}, working in {shared_checkout}. Do the job and finish. Your last message is the result handed back to that thread, so make it complete and self-contained; if you need something from it, end with the question. That thread may come back later with a follow-up, which you pick up with this context. You only answer that thread: you can't message other threads or spawn sub-agents of your own.",
        ),
        ThreadKind::Side { main_label, .. } => format!(
            "This is a side thread {in_project}: a throwaway thread the user opened from {main_label} for a quick side question. You work in {shared_checkout}, the same checkout as that thread.\n\n\
             - You start with none of that thread's history. When the question needs it, call `read_main_thread` (each turn's message and final reply, latest first), and `read_main_thread_turn` (one turn's tool calls and intermediate text) only for how that work was done.\n\
             - Nothing you say here reaches that thread on its own{}. Leave its files alone unless the user asks. To tell it something, when asked, `send_message` to `\"main\"`.",
            if ctx.has_project() { ", and you only read the board: don't change that thread's task" } else { "" },
        ),
        ThreadKind::Projectless => "This thread belongs to no project: it's for general questions and work outside a project, and runs in the user's home folder. It gets no project instructions, project memory, Actions or board.\n\n\
             - If the thread turns to work on a particular project, offer to tie this thread to it with `attach_to_project`: a project AI Leash knows (by name or folder; call it without `project` to list them) or a new one from a folder. Do it when the user agrees. The thread then moves under that project and works like any thread there from the next turn.".to_string(),
        ThreadKind::Plain => format!(
            "This is a thread in {project}, working in {}. It wasn't started for a task on the board, and no task reports to it.",
            match (in_worktree, ctx.elsewhere) {
                (true, true) => "one of its worktrees",
                (true, false) => "a worktree of its own",
                (false, _) => "the project's main checkout",
            },
        ),
    }
}

/// For an external agent with `ThreadContext::file_tools`.
const FILES: &str = "- **Files.** Edit with `edit_files` and look around with `explore`, many at once, not with scripts, heredocs, `sed` or `cat`. Files outside the project: your shell.";

/// (c) The tool rules for this kind of agent.
fn tool_rules(ctx: &ThreadContext) -> Vec<&'static str> {
    let mut rules = match ctx.backend {
        BackendKind::Native if !ctx.has_project() => vec![
            "- **Look before you answer or change anything.** Use `list_dir` and `grep` to find things and `read_file` to read them; `explore` does several searches and reads in one call. Don't guess at paths or file contents.",
            "- **Editing.** `read_file` first, then `edit_file` for a change to an existing file. Use `write_file` only for a new file or a full rewrite. For several changes at once, or in several files, `edit_files` makes them all in one call, or none.",
            "- **Commands.** `shell` runs a command to completion and blocks your turn. For anything that keeps running, pass `background: true`: you get a message when it ends, so don't poll it.",
            "- **Memory.** When the user states a lasting preference, or corrects you in a way that should apply next time, save it to `global` memory with `update_memory` right away, without being asked. This thread has no project, so no `project` memory. Keep it to durable facts.",
        ],
        BackendKind::Acp if !ctx.has_project() => vec![
            "- **Long-running commands** (servers, watchers, long builds): `shell`, `background: true`, never your shell's background mode, `&` or `nohup`. You're told when it ends; don't poll.",
            "- **Memory** is AI Leash's memory for all projects (`global`); this thread has no project, so no `project` memory. It isn't in your context: call `read_memory` with `global` at the start of a task. When the user states a lasting preference or corrects you for next time, save it with `update_memory` unasked; it replaces the whole file, so read first and merge. Durable facts only.",
        ],
        BackendKind::Native => vec![
            "- **Look before you answer or change anything.** Use `list_dir` and `grep` to find things and `read_file` to read them; `explore` does several searches and reads in one call. Don't guess at paths or file contents.",
            "- **Editing.** `read_file` first, then `edit_file` for a change to an existing file. Use `write_file` only for a new file or a full rewrite. For several changes at once, or in several files, `edit_files` makes them all in one call, or none.",
            "- **Commands.** `shell` runs a command to completion and blocks your turn (tests, builds, git, inspecting state). For anything that keeps running or takes minutes, pass `background: true`: it starts a background terminal the user can watch and stop, and returns its id at once. When it ends you get a message with its exit status and last output, so don't poll or wait for that. `read_terminal` shows its output so far, or waits for a text in it (`wait_for_text`, not `sleep`), `write_terminal` answers prompts, `stop_terminal` ends it.",
            "- **Actions** are the project's saved commands. For a dev server, watcher or `--watch` build the user will want again, call `list_actions` first: `run_action` a match and check it with `read_action`, or `create_action` one if none fits.",
            "- **Verify.** After starting or changing something, check the outcome (`read_terminal`, `read_action`, re-run the tests) instead of assuming it worked.",
            "- **Memory.** When the user states a lasting preference or project convention, or corrects you in a way that should apply next time, save it with `update_memory` right away, without being asked. Keep it to durable facts, not scratch state for the current task.",
        ],
        BackendKind::Acp => vec![
            "- **Long-running commands** (servers, watchers, builds): `shell`, `background: true`, never your shell's background mode or `&`. You're told when it ends; don't poll or `sleep`: `read_terminal` waits for a text. Dev servers suit an Action (`list_actions`).",
            "- **Memory** is AI Leash's memory for this project (`project`) and all projects (`global`). Not in your context: `read_memory` at the start of a task. When the user states a lasting preference or corrects you for next time, save it with `update_memory` unasked; it replaces the whole file, so read first and merge. Durable facts only.",
        ],
    };
    if ctx.file_tools {
        rules.insert(0, FILES);
    }
    // The project thread and a task's thread have their own board rules in
    // "This thread"; a sub-agent and a side thread only read the board.
    if ctx.has_project()
        && !matches!(
            ctx.kind,
            ThreadKind::Project
                | ThreadKind::Task { .. }
                | ThreadKind::SubAgent { .. }
                | ThreadKind::Side { .. }
        )
    {
        rules.push(
        "- **The board.** The project has a Kanban board of tasks the user plans with. When asked to plan or break down work, add it with `create_tasks` rather than only writing a list. `list_tasks` shows what's there. When you work on one of them here, `link_tasks` it, and set its status to `review` when you're done.",
    );
    }
    if ctx.allows_sub_agents() {
        rules.push(
            "- **Parallel work.** Hand independent parts to `spawn_sub_agent` in one call (`list_agent_options`: agents, models, efforts; a job's `worktree`: its checkout). Results arrive on their own as later turns; don't poll `list_sub_agents`.",
        );
    }
    if ctx.can_switch_worktree() {
        rules.push(SWITCH);
    }
    if ctx.can_need_cleanup() {
        rules.push(match ctx.kind {
            ThreadKind::SubAgent { .. } | ThreadKind::Side { .. } => CLEAN_UP_AFTER,
            _ => CLEAN_UP,
        });
    }
    // A sub-agent's reply goes to its owner's agent, not on screen.
    if !matches!(ctx.kind, ThreadKind::SubAgent { .. }) {
        rules.push(RICH_REPLIES);
    }
    rules.push("- **Show documents.** After writing a doc or HTML page to review, `open_file` it in their side panel.");
    rules.push("- **Live facts.** `thread_info` re-checks this thread's facts and task status.");
    rules.push(wrap_up(ctx));
    rules
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::board_tools;

    /// Task threads get their own worktree, as `start_task` gives them.
    fn ctx(kind: ThreadKind, backend: BackendKind) -> ThreadContext {
        let in_worktree = matches!(kind, ThreadKind::Task { .. });
        let loose = kind == ThreadKind::Projectless;
        ThreadContext {
            kind,
            backend,
            project_name: if loose { "" } else { "demo" }.into(),
            project_root: if loose { "" } else { "/proj/demo" }.into(),
            in_worktree,
            elsewhere: false,
            file_tools: false,
        }
    }

    /// `kind` in a thread with no project: a projectless thread's sub-agent or
    /// side thread.
    fn loose(kind: ThreadKind, backend: BackendKind) -> ThreadContext {
        ThreadContext {
            project_name: String::new(),
            project_root: String::new(),
            ..ctx(kind, backend)
        }
    }

    fn task() -> ThreadKind {
        ThreadKind::Task {
            name: "Task 12".into(),
            title: "Fix the diff colours".into(),
            started_by_project: false,
        }
    }

    fn kinds() -> Vec<ThreadKind> {
        vec![
            ThreadKind::Plain,
            ThreadKind::Project,
            task(),
            ThreadKind::SubAgent { owner: "p".into() },
            side(),
            ThreadKind::Projectless,
        ]
    }

    fn side() -> ThreadKind {
        ThreadKind::Side {
            main: "m".into(),
            main_label: "the thread of Task 12, *Fix the diff colours*".into(),
        }
    }

    fn every_context() -> Vec<ThreadContext> {
        [BackendKind::Native, BackendKind::Acp]
            .into_iter()
            .flat_map(|b| {
                kinds().into_iter().map(move |k| ctx(k, b)).chain([
                    loose(ThreadKind::SubAgent { owner: "p".into() }, b),
                    loose(side(), b),
                ])
            })
            .chain(kinds().into_iter().map(|kind| ThreadContext {
                file_tools: true,
                ..ctx(kind, BackendKind::Acp)
            }))
            .collect()
    }

    /// A phrase only its own kind's "This thread" section has.
    fn marker(kind: &ThreadKind) -> &'static str {
        match kind {
            ThreadKind::Plain => "It wasn't started for a task",
            ThreadKind::Project => "This is the project thread of",
            ThreadKind::Task { .. } => "This is the thread of Task ",
            ThreadKind::SubAgent { .. } => "You are a sub-agent",
            ThreadKind::Side { .. } => "This is a side thread",
            ThreadKind::Projectless => "This thread belongs to no project",
        }
    }

    #[test]
    fn a_task_the_project_thread_started_wraps_up_in_one_line() {
        let by_project = ThreadKind::Task {
            name: "Task 12".into(),
            title: "Fix the diff colours".into(),
            started_by_project: true,
        };
        for b in [BackendKind::Native, BackendKind::Acp] {
            let c = ctx(by_project.clone(), b);
            for text in [guidance(&c), first_prompt_block(&c)] {
                assert!(text.contains(WRAP_UP_REPORTED), "{text}");
                assert!(!text.contains(WRAP_UP), "{text}");
            }
            let mine = ctx(task(), b);
            assert!(guidance(&mine).contains(WRAP_UP));
            assert!(first_prompt_block(&mine).contains(WRAP_UP));
        }
    }

    #[test]
    fn first_prompt_block_says_to_flag_cleanup_where_the_tool_is() {
        for c in every_context() {
            assert_eq!(
                first_prompt_block(&c).contains("`set_needs_cleanup`"),
                c.can_need_cleanup(),
                "{:?}",
                c.kind
            );
        }
    }

    #[test]
    fn every_thread_but_a_sub_agent_is_nudged_to_rich_replies() {
        for c in every_context() {
            let text = guidance(&c);
            let sub = matches!(c.kind, ThreadKind::SubAgent { .. });
            assert_eq!(text.contains("**Rich replies.**"), !sub, "{:?}", c.kind);
        }
        assert!(RICH_REPLIES.contains("never the whole reply"));
    }

    #[test]
    fn each_kind_gets_its_own_section_and_no_other() {
        for c in every_context() {
            let text = guidance(&c);
            for other in kinds() {
                assert_eq!(
                    text.contains(marker(&other)),
                    other == c.kind,
                    "{:?}/{:?} vs {:?}",
                    c.backend,
                    c.kind,
                    other
                );
            }
        }
    }

    #[test]
    fn sections_come_in_order() {
        for c in every_context() {
            let text = guidance(&c);
            let at = |s: &str| text.find(s).unwrap();
            assert_eq!(at("# AI Leash"), 0);
            assert!(at("# AI Leash") < at("# This thread"));
            assert!(at("# This thread") < at(marker(&c.kind)));
            assert!(at(marker(&c.kind)) < at("# Using your tools"));
            assert!(at("# Using your tools") < at("# Guides"));
        }
    }

    #[test]
    fn task_thread_states_its_task_and_rules() {
        for b in [BackendKind::Native, BackendKind::Acp] {
            let text = guidance(&ctx(task(), b));
            assert!(text.contains("Task 12, *Fix the diff colours*"));
            assert!(text.contains("set its status to `review` (not `done`, unless the user asks"));
            assert!(text.contains("`send_message` to `\"project\"`"));
            assert!(text.contains("outside this task's scope"));
            assert!(text.contains(
                "You work in this task's own worktree, on its own branch; commit your work there."
            ));
            assert!(text.contains("Keep its description current with `update_task`."));
            assert!(text.contains("Other tasks only get links or dependency notes from you"));
            assert!(text.contains("Blocked or need a decision: `send_message`"));
            // Started by the user: it summarises here, and doesn't report.
            assert!(text.contains("summarise what you changed"));
            assert!(!text.contains("report to the project thread"));
        }
        let by_project = ThreadKind::Task {
            name: "Task 12".into(),
            title: "Fix the diff colours".into(),
            started_by_project: true,
        };
        let text = guidance(&ctx(by_project, BackendKind::Acp));
        assert!(text.contains("then report to the project thread with `send_message`"));
        assert!(text.contains("end your own reply with one line saying you sent it"));
        assert!(!text.contains("summarise what you changed"));
        let mut main = ctx(task(), BackendKind::Native);
        main.in_worktree = false;
        let text = guidance(&main);
        assert!(text.contains("You work in the project's main checkout."));
        assert!(!text.contains("commit your work"));
    }

    #[test]
    fn project_thread_plans_and_delegates() {
        let text = guidance(&ctx(ThreadKind::Project, BackendKind::Acp));
        assert!(text.contains("you plan and delegate"));
        assert!(text.contains("task threads do the work"));
        assert!(text.contains("Don't edit files, run builds or tests, or commit here"));
        // Its own section covers the board; the general rule would repeat it.
        assert!(!text.contains("- **The board.**"));
        assert!(text.contains("report back here with `send_message`"));
        assert!(text.contains("The user reviews and merges each task's work."));
    }

    #[test]
    fn nothing_is_conditional_on_the_thread_kind_any_more() {
        for c in every_context() {
            let text = guidance(&c);
            assert!(!text.contains("If this thread is"));
            assert!(!text.contains("If this is a task"));
        }
    }

    #[test]
    fn plain_thread_names_its_checkout() {
        let mut c = ctx(ThreadKind::Plain, BackendKind::Native);
        assert!(guidance(&c).contains("working in the project's main checkout"));
        c.in_worktree = true;
        assert!(guidance(&c).contains("working in a worktree of its own"));
    }

    #[test]
    fn no_paths_branches_or_agent_in_this_thread() {
        for mut c in every_context() {
            for in_worktree in [false, true] {
                c.in_worktree = in_worktree;
                for text in [this_thread(&c), first_prompt_block(&c)] {
                    assert!(!text.contains(".worktrees"), "{text}");
                    assert!(!text.contains("branch `"), "{text}");
                    assert!(!text.contains("model"), "{text}");
                }
            }
        }
    }

    #[test]
    fn only_sub_agents_are_not_told_to_spawn_sub_agents() {
        for c in every_context() {
            let text = guidance(&c);
            assert_eq!(
                text.contains("spawn_sub_agent"),
                c.allows_sub_agents(),
                "{:?}",
                c.kind
            );
            assert_eq!(text.contains("Sub-agents tab"), c.allows_sub_agents());
        }
    }

    #[test]
    fn every_agent_is_steered_to_shell_and_background_terminals() {
        for c in every_context() {
            let text = guidance(&c);
            assert!(text.contains("`background: true`"), "{:?}", c.kind);
            assert!(text.contains("above the message box"), "{:?}", c.kind);
            assert!(text.contains("poll"), "{:?}", c.kind);
        }
        let acp = guidance(&ctx(ThreadKind::Plain, BackendKind::Acp));
        assert!(acp.contains("never your shell's background mode"));
        for kind in kinds() {
            let block = first_prompt_block(&ctx(kind, BackendKind::Acp));
            assert!(block.contains(BACKGROUND_LINE));
        }
    }

    #[test]
    fn every_agent_is_told_about_thread_info() {
        for c in every_context() {
            assert!(
                guidance(&c).contains("`thread_info` re-checks"),
                "{:?}",
                c.kind
            );
        }
    }

    #[test]
    fn every_agent_is_told_to_open_docs_for_review() {
        for c in every_context() {
            assert!(guidance(&c).contains("`open_file` it"), "{:?}", c.kind);
        }
    }

    #[test]
    fn every_agent_is_pointed_at_every_guide() {
        for c in every_context() {
            let text = guidance(&c);
            for g in guides::GUIDES {
                assert!(text.contains(&format!("- `{}`: ", g.name)), "{}", g.name);
            }
            // The specs themselves are behind `read_guide` now.
            assert!(!text.contains("`keyValue`"));
        }
    }

    #[test]
    fn guidance_only_names_real_tools() {
        // Every backticked identifier that looks like a tool name must be one
        // this guidance's agent actually has.
        let sub_agents = ["spawn_sub_agent", "list_agent_options", "list_sub_agents"];
        let native = [
            "list_dir",
            "grep",
            "read_file",
            "edit_file",
            "edit_files",
            "explore",
            "write_file",
            "shell",
            "read_terminal",
            "wait_for_text",
            "write_terminal",
            "stop_terminal",
            "list_actions",
            "run_action",
            "read_action",
            "create_action",
            "update_memory",
        ];
        let bridge = [
            "shell",
            "read_terminal",
            "wait_for_text",
            "write_terminal",
            "stop_terminal",
            "list_actions",
            "run_action",
            "read_action",
            "create_action",
            "read_memory",
            "update_memory",
        ];
        for c in every_context() {
            let mut allowed: Vec<&str> = match c.backend {
                BackendKind::Native => native.to_vec(),
                BackendKind::Acp => bridge.to_vec(),
            };
            if !c.has_project() {
                allowed.retain(|n| !crate::tools::ACTION_TOOLS.contains(n));
            }
            allowed.extend(board_tools::board_tools_for(&c));
            if c.can_attach_to_project() {
                allowed.push("attach_to_project");
            }
            if c.allows_sub_agents() {
                allowed.extend(sub_agents);
            }
            if c.is_side_thread() {
                allowed.extend(crate::tools::main_thread::MAIN_THREAD_TOOLS);
            }
            if c.can_need_cleanup() {
                allowed.push("set_needs_cleanup");
            }
            if c.can_switch_worktree() {
                allowed.push("switch_worktree");
            }
            allowed.push("read_guide");
            allowed.push("thread_info");
            allowed.push("open_file");
            if c.file_tools {
                allowed.extend(crate::tools::FILE_TOOLS);
            }
            let text = guidance(&c);
            for name in text.split('`').skip(1).step_by(2) {
                if name.contains('_') && !name.contains(' ') && !name.starts_with("--") {
                    assert!(allowed.contains(&name), "unknown tool `{name}` in guidance");
                }
            }
        }
    }

    #[test]
    fn first_prompt_block_is_this_thread_and_a_guide_pointer() {
        for kind in kinds() {
            let c = ctx(kind, BackendKind::Acp);
            let block = first_prompt_block(&c);
            // The very same "This thread" text the instructions carry.
            assert!(guidance(&c).contains(&this_thread(&c)));
            assert!(block.contains(&format!("# This thread\n\n{}", this_thread(&c))));
            assert!(block.contains("It is not from the user."));
            for g in guides::GUIDES {
                assert!(block.contains(&format!("`{}`", g.name)), "{}", g.name);
            }
            // Only the pointer, not the guides' one-liners or the tool rules.
            assert!(!block.contains("# Using your tools"));
            assert!(!block.contains("# Guides"));
            assert!(block.len() < 1_500, "{} chars: {block}", block.len());
        }
    }

    #[test]
    fn side_thread_names_its_main_thread_and_reads_it_on_demand() {
        for b in [BackendKind::Native, BackendKind::Acp] {
            let text = guidance(&ctx(side(), b));
            assert!(text.contains(
                "opened from the thread of Task 12, *Fix the diff colours* for a quick side question"
            ));
            assert!(text.contains("You start with none of that thread's history."));
            assert!(text.contains("call `read_main_thread`"));
            assert!(text.contains("`read_main_thread_turn`"));
            assert!(text.contains("Nothing you say here reaches that thread"));
            assert!(text.contains("the project's main checkout, the same checkout"));
            // Not the task thread's own rules, nor the board-planning rule.
            assert!(!text.contains("set its status to `review`"));
            assert!(!text.contains("**The board.**"));
        }
        let mut in_wt = ctx(side(), BackendKind::Native);
        in_wt.in_worktree = true;
        assert!(guidance(&in_wt).contains("You work in that thread's own worktree"));
    }

    #[test]
    fn task_block_gives_the_worktree_fact_and_review_rules() {
        let block = first_prompt_block(&ctx(task(), BackendKind::Acp));
        assert!(block
            .contains("in this task's own worktree, on its own branch; commit your work there"));
        assert!(block.contains("set its status to `review`"));
        assert!(block.contains("Other tasks only get links"));
        assert!(block.contains("summarise what you changed"));
        assert!(block.contains("**Wrap up.**"));
    }

    #[test]
    fn every_thread_is_asked_to_wrap_up() {
        for c in every_context() {
            assert!(guidance(&c).contains("**Wrap up.** End a turn that did work"));
        }
    }

    #[test]
    fn a_projectless_thread_is_told_it_can_attach_and_has_no_project_tools() {
        for b in [BackendKind::Native, BackendKind::Acp] {
            let text = guidance(&ctx(ThreadKind::Projectless, b));
            assert!(text.contains("This thread belongs to no project"));
            assert!(text.contains("`attach_to_project`"));
            assert!(!text.contains("**The board.**"));
            assert!(!text.contains("Actions tab"));
            assert!(!text.contains("list_actions"));
            for kind in [ThreadKind::SubAgent { owner: "p".into() }, side()] {
                let text = guidance(&loose(kind, b));
                assert!(text.contains("outside any project"), "{text}");
                assert!(text.contains("the user's home folder"), "{text}");
                assert!(!text.contains("attach_to_project"), "{text}");
                assert!(!text.contains("(``)"), "{text}");
                assert!(!text.contains("read the board"), "{text}");
            }
        }
    }
}
