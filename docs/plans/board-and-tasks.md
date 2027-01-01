# A clearer board, and tasks that can point elsewhere

Plan, 29 Dec 2026. Replaces Tasks 115 (epic management) and 149 (sorting). Mock: [`board-mock.html`](./board-mock.html).

## Why

Nothing leaves the board. On 28 Dec it had 97 open tasks: 61 in Review, none in progress, and 23 of the 36 waiting ones untouched for at least 26 days. 15 of 28 epics had nothing open, and none was ever archived. A thread can only belong to one task, so work that covers several leaves the others behind in Review.

## Decisions

### Task ID

- A task has an optional **ID**: free text, up to 25 characters. Empty means `Task 12`, as now.
- There's no project prefix. Whoever creates or imports a task sets its ID, so one board can mix `ENG-482`, `OPS-91` and `Task 12`.
- Every task keeps its number underneath, and `Task 12` always finds it. Old messages and branches keep working.
- An ID is unique within its project, ignoring case. `Task 12` can't be the ID of any task but Task 12.
- A new branch uses the ID when there is one, made safe for git: `task/ENG-482-cut-the-transcripts`. Otherwise `task/12-…`, as now.

### Issue and pull request

- Two optional links, **Issue** and **Pull request**. Any `http(s)` address, from any tracker or host. Nothing is read out of the address.
- They show only as a link on the task's ID: the issue, or the pull request if there's no issue. A card's ⋯ menu opens either. No badges.
- AI Leash doesn't sync. An agent with a tracker's MCP server does, through `create_tasks` and `update_task`, which take `id`, `issue_url` and `pull_request_url`. `list_tasks` and `read_task` return them, so an agent can match what it already imported.

### Threads and tasks

- A thread has **linked tasks**: none, one or several. A task can be linked to several threads.
- Starting a task links it to its new thread. The user links others from the thread's menu (**Linked tasks…**), and an agent links its own thread's with a `link_tasks` tool. Creating tasks in a thread doesn't link them, or a planning thread would collect them all.
- `tasks.thread_id` stays: the thread a task was *started* in, which its card opens and whose worktree is its own.
- Marking a thread done offers its unfinished linked tasks as a checklist. In progress and Review start ticked, except where a worktree has work that could be lost. With only the task it was started for, it works as now.
- The thread's hover card lists its linked tasks, ID and title. Clicking one opens it on the board. Status, size and priority go.

### Thread names

A thread is named by its title alone. These still add the task and stop doing so:

| Where | Now | Code |
| --- | --- | --- |
| Command palette, hover card, phone mentions | `Task 12 · Title` | `threadLabel`, `core/text/threadTitle.ts` |
| Message senders, mention chips, `@` picker | `Task 12 · Title` | `threadSourceLabel`, `core/text/threadSource.ts` |
| Desktop notifications | `Task 12: Title` | `thread_title`, `crates/core/src/notifications.rs` |
| Phone notifications | `Task 12: Title` | `threadName`, `ui/mobile/threadRows.ts` |
| Phone, under a thread's name | `project · Task 12` | `openThreadPlace`, `ui/mobile/openThread.ts` |
| Side thread's "side of" line | `Task 12` | `SideThreadTab.tsx` |
| Senders as agents read them | `Task 12 (Title)` | `who`, `crates/core/src/board/messaging.rs` |
| Web demo | `Task 12 · Title` | `sceneData.ts`, `SidePane.tsx` |

What stays: searching a task's ID still finds its threads, and agents are still told which tasks they work on and how to address a task's thread. Messages already saved keep their text. The docs that describe the old names change too (`threads.md`, `notifications.md`, `ui-shell.md`, `mobile.md`).

### Sorting

- **Sort**: Manual order (default), Created or Updated, newest or oldest first. Remembered per project and per device, like the epic filter. It applies to every column and within epic lanes.
- While sorted, a card can move to another column but not within one.
- Reordering a card must stop counting as an update. `move_task` sets `updated_at` even within a column today, which would spoil both this order and the ages on cards.

### Epics and tidying

- An epic is **Finished** by itself once it has tasks and none is open. It leaves the filter, lanes and pickers, and is back when a task is added.
- **Park** replaces Archive (same column, `archived`). A parked epic's unfinished tasks leave the board, those in Review included.
- The Epics window groups Active, Parked and Finished, with progress, last activity and **Finish n…**.
- **Finish…** on Review and on an epic finishes several tasks from a checklist. Tasks whose worktree could lose work start unticked.
- Backlog folds to a strip, like Done.
- Waiting cards show how long they've been untouched.
- **Tidy up** goes through Todo and Backlog, longest untouched first: Keep, move to the other column, Drop, or Park the epic.
- A **dropped** task is in Done, marked Dropped. Keep counts as touching the task.
- Nothing finishes, expires or moves by itself.

## Data

One migration (the next is v37):

- `tasks`: `label TEXT`, `issue_url TEXT`, `pull_request_url TEXT`, `dropped INTEGER NOT NULL DEFAULT 0`, and a unique index on `(project_id, label COLLATE NOCASE)` where `label` isn't null.
- `thread_tasks (thread_id, task_id, position, PRIMARY KEY (thread_id, task_id))`, filled from `tasks.thread_id`. Rows go with their thread or task.

Host API, additive only: `BoardTask` gets `label`, `issueUrl`, `pullRequestUrl`, `isDropped`; `Thread` gets `linkedTasks` (`id`, `number`, `label`, `title`). `taskId` and `taskNumber` stay for released phones. New methods: linking a thread's tasks, and finishing several tasks at once.

All dev builds share one database, so once this migration runs, older branches won't start.

## Phases

One branch per phase, one commit per task.

1. **Tasks and links:** migration and host API; ID and links in the task window, cards and agent tools; `thread_tasks` and `link_tasks`.
2. **Threads:** names without the task everywhere; linked tasks in the hover card and the thread's menu; marking done with several tasks.
3. **Board:** sorting; Finish…; Backlog strip and ages; the Epics window with Park and Finished; Drop and Tidy up.
4. **Phone:** the same on the phone, matching the desktop.

Docs, stories and play tests go with each task.
