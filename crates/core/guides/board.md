# The board

Each project has a Kanban board of tasks the user plans with. Columns, in order: `backlog`, `todo`, `in_progress`, `review`, `done`. Each task has a number, always written `Task 12` (never `#12`, which is a PR, or a bare `12`), and may have an ID of its own in its place (`ENG-482`): call it that where it has one, though `Task 12` always finds it too. It has a title, a Markdown description, a priority (`urgent`, `high`, `medium`, `low`), an optional size (`xs` to `xl`) and an optional epic that groups related tasks, and may link to an issue and a pull request, on any site. `list_tasks` leaves out the tasks of parked epics, which the user put aside.

## Planning

- When asked to plan or break down work, add it with `create_tasks` rather than only writing a list. Several tasks go in one call; naming an epic that doesn't exist yet creates it. New tasks go to `todo` unless you give a `status`.
- Write each title as a short imperative, and put the context, acceptance criteria and pointers into the code in the description — a task's thread starts from that description alone.
- A task can name the model, effort and permission its thread starts with; leave them out for the defaults in Settings. Only `start_task` takes an `agent` (see `list_agent_options` for valid agent, model and effort values).
- `list_tasks` and `list_epics` show what's there; `read_task` reads one task in full.

## Tasks from another tracker

AI Leash doesn't sync with Jira, Linear, GitHub and the like by itself: you do, when the user asks, with that tracker's own tools (its MCP server or CLI).

- Bring an issue in with `create_tasks`: its ID there as `id` ("ENG-482", 25 characters at most), its link as `issue_url`. An `id` is taken once per board, so look with `list_tasks` (with `include_done`, and `offset` for the pages after the first) first, and `update_task` what's already there.
- Give a task its `pull_request_url` once there's a pull request for it.
- Send changes back to the tracker only as far as the user asked for it.

## Running tasks

- `start_task` gives a task its own thread — in a new git worktree on its own branch, in a git project — which starts working on it at once, and moves it to `in_progress`.
- Threads talk with `send_message`: to `"project"` from a task's thread, to a task's number or ID (`"Task 12"`) for the thread that works on it, or to any thread by a handle from `list_threads`. The other side is woken up to act on it. Nothing is forwarded on its own: a reply is another `send_message`, so don't poll and don't expect a thread's own replies to reach you.

## A thread's tasks

A thread can work on several tasks, and a task in several threads. Starting a task links its new thread. When you take on another task here, or work on one in a thread that wasn't started for any, link it yourself with `link_tasks`, and keep its status current like your own. It makes no difference how a task came to be linked: the user sees a thread's tasks on it, and can finish them with it. Tasks you only plan or mention stay unlinked, so the project thread has none.

## Finishing

- A thread sets its task to `review` with `update_task` when the work on it is done, and summarises what it changed and anything left for the reviewer: to the project thread with `send_message` if the project thread started it, in its own thread if the user did. `done` is the user's: they review and merge the work, then move it to Done. That closes the task's threads that have no other open task, and removes the worktree that was made for it. Set `done` yourself only when the user asks you to; your own thread then stays open. A task nobody is going to do is dropped, also when the user says so: status `done` with `dropped`.
- Any thread that's marked as done takes the worktree that was made for it along, once the user agreed to lose what's only there. For any other worktree, the user is asked whether it goes.
- A thread that left something to clean up (extra worktrees, test data) says so with `set_needs_cleanup`. The user is asked about it before the thread is done, and an agent can't set `done` on a task while that would close another thread with something to clean up. Clean up what you can before you ask for review.
- Work outside a task's scope goes on the board as a new task with `create_tasks`, not into the current task.
