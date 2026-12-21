# The board

Each project has a Kanban board of tasks the user plans with. Columns, in order: `backlog`, `todo`, `in_progress`, `review`, `done`. Each task has a number, always written `Task 12` (never `#12`, which is a PR, or a bare `12`), a title, a Markdown description, a priority (`urgent`, `high`, `medium`, `low`), an optional size (`xs` to `xl`) and an optional epic that groups related tasks.

## Planning

- When asked to plan or break down work, add it with `create_tasks` rather than only writing a list. Several tasks go in one call; naming an epic that doesn't exist yet creates it. New tasks go to `todo` unless you give a `status`.
- Write each title as a short imperative, and put the context, acceptance criteria and pointers into the code in the description — a task's thread starts from that description alone.
- A task can name the model, effort and permission its thread starts with; leave them out for the board's defaults. Only `start_task` takes an `agent` (see `list_agent_options` for valid agent, model and effort values).
- `list_tasks` and `list_epics` show what's there; `read_task` reads one task in full.

## Running tasks

- `start_task` gives a task its own thread — in a new git worktree on its own branch, in a git project — which starts working on it at once, and moves it to `in_progress`.
- Threads talk with `send_message`: to `"project"` from a task's thread, to a task's number (`"Task 12"`) from the project thread, or to any thread by a handle from `list_threads`. The other side is woken up to act on it. Nothing is forwarded on its own: a reply is another `send_message`, so don't poll and don't expect a thread's own replies to reach you.

## Finishing

- A task's thread sets its own task to `review` with `update_task` when its work is done, and summarises what it changed and anything left for the reviewer: to the project thread with `send_message` if the project thread started it, in its own thread if the user did. It never sets `done`: the user reviews and merges the work, then moves it to Done (which removes its worktree).
- Work outside a task's scope goes on the board as a new task with `create_tasks`, not into the current task.
