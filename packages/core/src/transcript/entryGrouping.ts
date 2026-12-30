import type { PanelEntry, TurnFigures } from "./panelEntry.ts";

// The assistant text entries that are the last chunk of their reply group,
// and so show the copy/timestamp/"Worked for" footer — a turn's reply can be
// split into several text entries by tool calls interleaved in between (see
// the backend's `TurnSegment`), and only the group's final chunk should show
// it, not every intermediate one. A group is "closed" once a later user text
// entry shows up (a new turn has definitely started, so this group is done
// regardless of whether the agent is still sending); otherwise its last
// chunk trails off the end of `entries` and is still part of whatever's
// actively being sent, so its footer stays hidden until `sending` clears.
// One backward pass: each entry only needs the nearest text entry after it.
export function visibleFinalChunks(
  entries: PanelEntry[],
  sending: boolean,
): Set<number> {
  const finals = new Set<number>();
  // The role of the nearest text entry after the one being looked at.
  let next: "none" | "user" | "assistant" = "none";
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    // A turn the agent started on its own closes the one before it, as a
    // user message does.
    if (e.kind === "turn_start") {
      next = "user";
      continue;
    }
    if (e.kind !== "text") continue;
    if (e.role === "assistant") {
      if (next === "user" || (next === "none" && !sending)) finals.add(i);
      next = "assistant";
    } else {
      next = "user";
    }
  }
  return finals;
}

// Where each finished turn's figures show (its report: cost, permission
// denials, compactions, and its time): kept on the entry that opened the turn
// (a user message or an agent-started `turn_start`), shown in the footer of the
// turn's last text chunk (`finalChunks`), keyed by its index in `footers`; its
// time goes on the "Worked for" row that text closes instead, if there's one,
// in `works`, keyed by that row's first index. A turn with no closing text has
// its last "Worked for" row stand in for all of them. A turn with neither shows
// no figures.
export function turnFigurePlacement(
  entries: PanelEntry[],
  finalChunks: Set<number>,
  items: RenderItem[],
): {
  footers: Map<number, TurnFigures>;
  works: Map<number, TurnFigures>;
} {
  const footers = new Map<number, TurnFigures>();
  const works = new Map<number, TurnFigures>();
  // The first index of each "Worked for" row, by the reply that closes it.
  const closedBy = new Map<number, number>();
  for (const item of items) {
    if (item.kind === "work" && item.replyIndex !== null) {
      closedBy.set(item.replyIndex, item.indices[0]);
    }
  }
  let end = entries.length;
  for (let start = entries.length - 1; start >= 0; start--) {
    const opener = entries[start];
    const isOpener =
      opener.kind === "turn_start" ||
      (opener.kind === "text" && opener.role === "user");
    if (!isOpener) continue;
    if (opener.turn) place(opener.turn, start, end);
    end = start;
  }
  function place(turn: TurnFigures, start: number, end: number) {
    for (let i = end - 1; i > start; i--) {
      if (!finalChunks.has(i)) continue;
      const work = closedBy.get(i);
      if (work === undefined) {
        footers.set(i, turn);
      } else {
        footers.set(i, { report: turn.report });
        works.set(work, { seconds: turn.seconds });
      }
      return;
    }
    const last = items.findLast(
      (item) =>
        item.kind === "work" &&
        item.indices[0] > start &&
        item.indices[0] < end,
    );
    if (last) works.set(firstIndex(last), turn);
  }
  return { footers, works };
}

export type ActivityItem =
  | { kind: "single"; index: number }
  // `live`: what the running turn is doing right now, every step shown
  // however many there are. A number, the group's place among them, as its
  // steps come and go.
  | { kind: "activitygroup"; indices: number[]; live?: number };

export type RenderItem =
  | ActivityItem
  // `replyIndex` is the reply text that closes the folded work; null for work
  // a background result cut short before any reply (see `groupEntries`). `isRunning`: the turn is
  // still going, and this is what it has done so far; `start` is then the
  // index its fold will start at once the turn ends. The steps in it can come
  // to start earlier than they did (the message a turn opens with joins them
  // when the next one starts), so the row is keyed on `start`.
  | {
      kind: "work";
      indices: number[];
      replyIndex: number | null;
      isRunning?: true;
      start?: number;
    };

// The tool entries that stand for a sub-agent: the `spawn_sub_agent` call
// that starts one (or several) and the `sub_agent_result` entry its finished
// result arrives as in the parent (`thread::record_sub_agent_result`), for the
// native agent and external agents alike. An external agent reports our
// MCP tool under its own name for it (`mcp__ai-leash__spawn_sub_agent`,
// `ai-leash: spawn_sub_agent`, `spawn_sub_agent (MCP)`; see `ourTool`); a
// live `spawn_sub_agent` also carries the `subAgents` it started.
const SUB_AGENT_TOOL = ourTool("spawn_sub_agent|sub_agent_result");
const SUB_AGENT_RESULT = ourTool("sub_agent_result");
// What a thread hears back about work it left running in the background: a
// sub-agent's result, or a background terminal's exit
// (`tools::terminal_tools::exit_notice`). Each opens the turn that reacts
// to it (after a `turn_start`, `thread::open_background_turn`).
const BACKGROUND_RESULT = ourTool("sub_agent_result|terminal_exited");
const TERMINAL_EXIT = ourTool("terminal_exited");

// A tool name that is one of `tools` (a regex alternation), bare or as an
// external agent names our MCP tool: a server prefix (`mcp__ai-leash__`,
// `ai-leash: `, `ai-leash-`) and/or an ` (MCP)` suffix. The whole name
// must be that, not just contain it: Claude Code's tool search is titled
// "Load mcp__ai-leash__update_task, mcp__ai-leash__send_message", which
// isn't a message sent to anyone.
function ourTool(tools: string): RegExp {
  return new RegExp(
    `^(?:[\\w.-]+(?:__|:\\s*|-))?(?:${tools})(?:\\s*\\(MCP\\))?$`,
    "i",
  );
}

export function isSubAgentEntry(entry: PanelEntry): boolean {
  if (entry.kind !== "tool") return false;
  if (entry.subAgents && entry.subAgents.length > 0) return true;
  return SUB_AGENT_TOOL.test(entry.name);
}

// A sub-agent's finished result (`thread::record_sub_agent_result`): rendered
// as its own block (`SubAgentResult`), never inside a group or a fold.
export function isSubAgentResult(entry: PanelEntry): boolean {
  return entry.kind === "tool" && SUB_AGENT_RESULT.test(entry.name);
}

// A background result (`BACKGROUND_RESULT`): rendered as its own incoming
// line (`SubAgentResult`, `TerminalExit`), never inside a group or a fold.
export function isBackgroundResult(entry: PanelEntry): boolean {
  return entry.kind === "tool" && BACKGROUND_RESULT.test(entry.name);
}

// A background terminal's exit, as its thread is told
// (`tools::terminal_tools::exit_notice`).
export function isTerminalExit(entry: PanelEntry): boolean {
  return entry.kind === "tool" && TERMINAL_EXIT.test(entry.name);
}

// A message this thread's agent sent another thread (`send_message`, under its
// own name or an external agent's MCP name for it).
const SEND_MESSAGE = ourTool("send_message");

export function isOutgoingMessage(entry: PanelEntry): boolean {
  return entry.kind === "tool" && SEND_MESSAGE.test(entry.name);
}

// A message this thread's agent sent one of its sub-agents to continue it
// (`message_sub_agent`, under any of its names).
const SUB_AGENT_MESSAGE = ourTool("message_sub_agent");

export function isSubAgentMessage(entry: PanelEntry): boolean {
  return entry.kind === "tool" && SUB_AGENT_MESSAGE.test(entry.name);
}

// The `spawn_sub_agent` call that starts sub-agents (not their results).
export function isSubAgentSpawn(entry: PanelEntry): boolean {
  return isSubAgentEntry(entry) && !isSubAgentResult(entry);
}

// Something this thread's agent did with its browser page (`BROWSER_TOOLS`).
const BROWSER_CALL = ourTool("browser_\\w+");

export function isBrowserCall(entry: PanelEntry): boolean {
  return entry.kind === "tool" && BROWSER_CALL.test(entry.name);
}

// What this thread sends elsewhere — a message to another thread, sub-agents'
// jobs, a message continuing a sub-agent — shown as lines of their own on
// the left (`Outgoing.tsx`), never inside a group or a fold.
export function isOutgoing(entry: PanelEntry): boolean {
  return (
    isOutgoingMessage(entry) ||
    isSubAgentSpawn(entry) ||
    isSubAgentMessage(entry)
  );
}

// Groups runs of consecutive thinking/tool entries so the transcript can
// show only the latest activity by default (see `ActivityGroup`) instead of
// every individual step — a multi-step agent turn can otherwise bury the
// actual thread. Every run is a group, even of one step, so a run
// keeps its item (and its `ActivityGroup`) as it grows; only a run of
// `GROUP_MIN` or more steps hides any of them (`hiddenSteps`). Sub-agent
// entries (`isSubAgentEntry`) and background results (`isBackgroundResult`)
// are never grouped: each is its own `single` item and ends the run before
// it, so a sub-agent's start and result, and a terminal's exit, always show
// as rows of their own (a start can still sit inside a finished turn's
// `work` fold; a result never does).
// `indices` restricts grouping to those entries (used for the inside of a
// collapsed `work` item); defaults to all of them.
export function groupActivity(
  entries: PanelEntry[],
  indices: number[] = entries.map((_, i) => i),
): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const i of indices) {
    const entry = entries[i];
    const isActivity =
      entry.kind === "thinking" ||
      entry.kind === "tool" ||
      entry.kind === "status" ||
      entry.kind === "plan";
    if (
      isActivity &&
      !isSubAgentEntry(entry) &&
      !isBackgroundResult(entry) &&
      !isOutgoing(entry)
    ) {
      const last = items[items.length - 1];
      if (last && last.kind === "activitygroup") {
        last.indices.push(i);
      } else {
        items.push({ kind: "activitygroup", indices: [i] });
      }
    } else {
      items.push({ kind: "single", index: i });
    }
  }
  return items;
}

// Below this many steps a run shows all of them and no "Show N more": a
// button for one or two hidden rows would take about as much room as they do.
export const GROUP_MIN = 3;

// How many of a run's `length` steps `ActivityGroup` hides behind its
// "Show N more" (all but the latest), or 0 for a run too short to collapse.
export function hiddenSteps(length: number): number {
  return length >= GROUP_MIN ? length - 1 : 0;
}

// The entry an item starts at. That entry stays the same while the item grows
// or changes kind (a finished turn's work folding into `work`), so its id is the
// key for a transcript row that must not remount when that happens.
export function firstIndex(item: RenderItem): number {
  return item.kind === "single" ? item.index : item.indices[0];
}

// Still going: a tool call with no result yet, a plan waiting on the user, a
// thought being streamed.
function isRunningStep(entry: PanelEntry, isLast: boolean): boolean {
  if (entry.kind === "tool") return entry.result === undefined;
  if (entry.kind === "plan") {
    return entry.plan.kind === "text" && entry.plan.approval === "pending";
  }
  return entry.kind === "thinking" && isLast && !entry.done;
}

// A stretch of the running turn, cut down to what the agent is up to: the
// steps running now (or, between steps, the latest one) and what it sent
// elsewhere, in order, then its latest message (`message`, the whole turn's: a
// compaction can split a turn, and the stretch before it has nothing current
// to say). The message is last, whenever it was said, so it stays put at the
// end of the transcript while the steps over it come and go. Everything else
// is one `work` item before them, which the finished turn's fold then takes
// over from in place.
function groupRunning(
  entries: PanelEntry[],
  turn: number[],
  message: number,
): RenderItem[] {
  const last = entries.length - 1;
  const running = turn.filter(
    (i) => !isOutgoing(entries[i]) && isRunningStep(entries[i], i === last),
  );
  // Between steps the one just done stands in, so the row doesn't come and go.
  const latest = turn[turn.length - 1];
  if (
    running.length === 0 &&
    latest === last &&
    latest !== message &&
    !isOutgoing(entries[latest])
  ) {
    running.push(latest);
  }
  const runningNow = new Set(running);
  const isShown = (i: number) => runningNow.has(i) || isOutgoing(entries[i]);
  const steps = turn.filter((i) => i !== message);
  const work = steps.filter((i) => !isShown(i));
  const hasWork = work.some(
    (i) => entries[i].kind === "thinking" || entries[i].kind === "tool",
  );
  const items: RenderItem[] = hasWork
    ? [
        {
          kind: "work",
          indices: work,
          replyIndex: null,
          isRunning: true,
          start: turn.find((i) => !isOutgoing(entries[i])),
        },
      ]
    : [];
  let live = 0;
  for (const item of groupActivity(
    entries,
    hasWork ? steps.filter(isShown) : steps,
  )) {
    items.push(
      item.kind === "activitygroup" ? { ...item, live: live++ } : item,
    );
  }
  if (turn.includes(message)) items.push({ kind: "single", index: message });
  return items;
}

// Like `groupActivity`, but a finished turn's work — everything between the
// user's message and the trailing run of assistant text that closes the
// reply (thinking, tool calls, intermediate text) — is folded into a single
// `work` item (see `WorkSummary`), leaving only that final text, which is
// where the agent's summary/result lives, on show. The turn still in flight
// (`sending`) folds what it has done so far and keeps what it's up to on show
// (`groupRunning`). A turn with no tool/thinking activity is left alone. A
// finished turn that didn't end on
// assistant text (cancelled, stopped at a refused tool call, failed
// mid-tool) folds whole, with `replyIndex` null: its "Worked for" row is
// all it shows. With `collapse` off (the "Collapse the agent's steps"
// preference) this is just `groupActivity`.
//
// What the agent sends elsewhere (`isOutgoing`: a `send_message`, a
// `spawn_sub_agent`) stays on show in a finished turn, but doesn't split it:
// the turn's work still folds into one `work` item, and the outgoing lines
// follow it as `single` items, before the reply. A turn that ends on one
// (a task thread reporting back, say) counts as finished, reply or not.
//
// A background result (`isBackgroundResult`: a sub-agent's result, a
// terminal's exit) is a boundary, like a user message or a note: it is a
// `single` item of its own and never inside a fold, and the stretch before
// it is a segment of its own. So is a compaction (an agent can compact in
// the middle of a turn), which must stay on show. A segment that ends on reply text folds as
// above (the result usually starts the agent's next turn). One with no
// reply (the result or compaction cut into mid-work, or the turn ended
// without one) folds too, with `replyIndex` null, once the turn is no
// longer running — i.e. unless it is part of the in-flight turn (no user
// message or note after it while `sending`).
export function groupEntries(
  entries: PanelEntry[],
  sending: boolean,
  collapse: boolean,
): RenderItem[] {
  if (!collapse) return groupActivity(entries);
  const items: RenderItem[] = [];
  // A note arrives between turns, so it ends one like a user message does,
  // and so does a turn the agent starts on its own (`turn_start`), which
  // then folds apart from the one before with its own time.
  const isUserText = (e: PanelEntry) =>
    (e.kind === "text" && e.role === "user") ||
    e.kind === "note" ||
    e.kind === "turn_start";
  const isBoundary = (e: PanelEntry) =>
    isUserText(e) ||
    isBackgroundResult(e) ||
    e.kind === "compaction" ||
    e.kind === "agent_switch";
  const isReplyText = (e: PanelEntry) =>
    e.kind === "text" && e.role === "assistant";
  let lastUser = -1;
  let lastMessage = -1;
  entries.forEach((e, i) => {
    if (isUserText(e)) lastUser = i;
    if (isReplyText(e)) lastMessage = i;
  });
  let start = 0;
  while (start < entries.length) {
    if (isBoundary(entries[start])) {
      items.push({ kind: "single", index: start });
      start++;
      continue;
    }
    let end = start;
    while (end < entries.length && !isBoundary(entries[end])) end++;
    // The tail that stays on show: the closing reply text, with any
    // outgoing lines among it or just before it, and any status lines after
    // it (Claude Code's "Background task completed", which comes right
    // before the turn it starts on its own).
    let replyStart = end;
    while (replyStart > start && entries[replyStart - 1].kind === "status") {
      replyStart--;
    }
    const statusStart = replyStart;
    while (
      replyStart > start &&
      (isReplyText(entries[replyStart - 1]) ||
        isOutgoing(entries[replyStart - 1]))
    ) {
      replyStart--;
    }
    // Statuses after the work itself, with no reply, are part of the work.
    if (replyStart === statusStart) replyStart = end;
    const turn = Array.from({ length: end - start }, (_, k) => start + k);
    const tail = turn.slice(replyStart - start);
    const before = turn.slice(0, replyStart - start);
    const work = before.filter((i) => !isOutgoing(entries[i]));
    const sent = before.filter((i) => isOutgoing(entries[i]));
    const hasWork = work.some(
      (i) => entries[i].kind === "thinking" || entries[i].kind === "tool",
    );
    const replies = tail.filter((i) => isReplyText(entries[i]));
    const hasReply = replies.length > 0;
    const inFlight = sending && (end === entries.length || start > lastUser);
    const fold = hasReply
      ? hasWork && !(sending && end === entries.length)
      : hasWork && !inFlight;
    if (fold) {
      items.push({
        kind: "work",
        indices: work,
        replyIndex: hasReply ? replies[replies.length - 1] : null,
      });
      for (const i of sent) items.push({ kind: "single", index: i });
      items.push(...groupActivity(entries, tail));
    } else if (inFlight) {
      items.push(...groupRunning(entries, turn, lastMessage));
    } else {
      items.push(...groupActivity(entries, turn));
    }
    start = end;
  }
  return items;
}

// Puts the running turn's latest message back among its steps once its
// "Earlier steps" are open: at the end it's there to be read on its own, but
// with the steps on show it reads best where it was said, inside the fold or,
// with no folded step after it, between the fold and what came after.
// `openWorks` holds the id of the entry each opened fold starts at.
export function placeMessageInOpenWork(
  entries: PanelEntry[],
  items: RenderItem[],
  openWorks: ReadonlySet<string>,
): RenderItem[] {
  const work = items.filter((item) => item.kind === "work").pop();
  if (work?.kind !== "work" || !work.isRunning) return items;
  const start = work.start ?? work.indices[0];
  if (!openWorks.has(entries[start].id)) return items;
  const message = items.find((item) => {
    if (item.kind !== "single") return false;
    const entry = entries[item.index];
    return (
      item.index >= start && entry.kind === "text" && entry.role === "assistant"
    );
  });
  if (message?.kind !== "single") return items;
  if (message.index > work.indices[work.indices.length - 1]) {
    const rest = items.filter((item) => item !== message);
    const next = rest.findIndex(
      (item, i) => i > rest.indexOf(work) && firstIndex(item) > message.index,
    );
    rest.splice(next < 0 ? rest.length : next, 0, message);
    return rest;
  }
  const indices = [...work.indices, message.index].sort((a, b) => a - b);
  return items.flatMap((item) => {
    if (item === message) return [];
    return item === work ? [{ ...work, indices }] : [item];
  });
}

// Whether this turn has produced anything visible yet — before that, the
// bottom "Working for…" indicator shows "Waiting" rather than a running
// clock, since there's nothing to measure the *progress* of yet, just the
// wait for the model to respond at all.
export function hasTurnActivity(entries: PanelEntry[]): boolean {
  const last = entries[entries.length - 1];
  return !!(
    last &&
    ((last.kind === "text" && last.role === "assistant") ||
      last.kind === "thinking" ||
      last.kind === "tool" ||
      last.kind === "status" ||
      last.kind === "plan")
  );
}

// How the grouped items become `ThreadMessageList` rows: a user message is
// its own `ThreadMessage`; whatever came in from elsewhere (another thread's
// message, a note, a follow event, a background result) its own incoming
// row, on the right with the user's; a compaction its own system row;
// and everything the agent did in
// between (activity, folded work, reply text) one assistant `ThreadMessage`,
// so a turn's tool rows, prose and footer share one left edge. A turn the agent
// starts on its own (`turn_start`) is a row of its own too, set apart from the
// one before it like any other turn.
export type Row =
  | { kind: "user"; key: string; item: RenderItem }
  | { kind: "incoming"; key: string; item: RenderItem }
  | { kind: "system"; key: string; item: RenderItem }
  | { kind: "assistant"; key: string; items: RenderItem[] };

function isTurnStart(entries: PanelEntry[], item: RenderItem): boolean {
  return item.kind === "single" && entries[item.index].kind === "turn_start";
}

export function toRows(entries: PanelEntry[], items: RenderItem[]): Row[] {
  const rows: Row[] = [];
  const idAt = (index: number) => entries[index].id;
  for (const item of items) {
    if (item.kind === "single") {
      const entry = entries[item.index];
      if (entry.kind === "text" && entry.role === "user" && !entry.from) {
        rows.push({ kind: "user", key: entry.id, item });
        continue;
      }
      // Another thread's message or note, or a background result: a row of
      // its own on the right, outside any agent turn.
      if (
        (entry.kind === "text" && entry.role === "user") ||
        entry.kind === "note" ||
        isBackgroundResult(entry)
      ) {
        rows.push({ kind: "incoming", key: entry.id, item });
        continue;
      }
      // A compaction or an agent switch: a divider of its own across the
      // transcript.
      if (entry.kind === "compaction" || entry.kind === "agent_switch") {
        rows.push({ kind: "system", key: entry.id, item });
        continue;
      }
    }
    const last = rows[rows.length - 1];
    if (isTurnStart(entries, item) && last?.kind === "assistant") {
      // What set it off ("Background task completed") comes right before it,
      // and belongs with it.
      const cause = last.items[last.items.length - 1];
      const isCause =
        last.items.length > 1 &&
        cause.kind === "activitygroup" &&
        cause.indices.every((i) => entries[i].kind === "status");
      const opening = isCause ? last.items.splice(-1) : [];
      rows.push({
        kind: "assistant",
        key: idAt(firstIndex(opening[0] ?? item)),
        items: [...opening, item],
      });
      continue;
    }
    if (last?.kind === "assistant") {
      last.items.push(item);
      last.key = idAt(Math.min(...last.items.map(firstIndex)));
    }
    // Keyed on the turn's first entry whatever its first item is, since
    // that item changes kind as the turn finishes (its work folding into
    // `work`, ahead of what the turn began with): the row must not remount
    // for that.
    else {
      rows.push({
        kind: "assistant",
        key: idAt(firstIndex(item)),
        items: [item],
      });
    }
  }
  // One that came to nothing has nothing to show; the last may still.
  return rows.filter(
    (row, r) =>
      r === rows.length - 1 ||
      row.kind !== "assistant" ||
      !row.items.every((item) => isTurnStart(entries, item)),
  );
}
