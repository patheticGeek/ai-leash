import { describe, expect, it } from "vitest";
import { outputBlock } from "../src/engine.js";
import {
  newOutput,
  SKIPPED_OUTPUT,
  TaskOutputPoll,
  type TaskOutputRead,
} from "../src/shell-output.js";
import {
  harness,
  loadFixture,
  openV2,
  promptV2,
  type Update,
  until,
} from "./replay.js";

/**
 * Live shell output (`shell-output.ts`), replayed from
 * `playground/sdk-probes/runs/claude-40-live-shell-*`: a foreground loop
 * Claude Code made a task of after ~3.5 s, and the same loop in the
 * background, with the `get_task_output` reads the probe recorded.
 */

const read = (output: string, extra: Partial<TaskOutputRead> = {}) => ({
  output,
  total_bytes: Buffer.byteLength(output),
  truncated: false,
  ...extra,
});

describe("newOutput", () => {
  it("passes on only what a read adds", () => {
    expect(newOutput(read("a\n"), 0)).toEqual({ text: "a\n", sent: 2 });
    expect(newOutput(read("a\nb\n"), 2)).toEqual({ text: "b\n", sent: 4 });
    expect(newOutput(read("a\nb\n"), 4)).toBeUndefined();
  });

  it("counts bytes, not characters", () => {
    expect(newOutput(read("é\nü\n"), 3)).toEqual({ text: "ü\n", sent: 6 });
  });

  it("takes the new end of a truncated read", () => {
    const tail = "x".repeat(100);
    expect(
      newOutput(read(tail, { total_bytes: 10_000, truncated: true }), 9_950),
    ).toEqual({ text: "x".repeat(50), sent: 10_000 });
  });

  it("marks output it skipped when a read doesn't reach back", () => {
    const tail = "y".repeat(10);
    expect(
      newOutput(read(tail, { total_bytes: 10_000, truncated: true }), 100),
    ).toEqual({ text: `${SKIPPED_OUTPUT}${tail}`, sent: 10_000 });
  });

  it("waits for a character still being written", () => {
    expect(newOutput(read("ab�", { total_bytes: 4 }), 0)).toBeUndefined();
  });
});

describe("TaskOutputPoll", () => {
  it("stops when the output is dropped (a foreground command ended)", async () => {
    const reads = [read("one\n"), read("one\ntwo\n"), read("")];
    const out: string[] = [];
    let i = 0;
    const poll = new TaskOutputPoll(
      async () => reads[Math.min(i++, reads.length - 1)],
      (t) => out.push(t),
      2,
    );
    await until(() => i >= 3);
    await new Promise((r) => setTimeout(r, 20));
    // the empty read stopped it
    expect(i).toBe(3);
    poll.stop();
    expect(out).toEqual(["one\n", "two\n"]);
    expect(poll.published).toBe(true);
  });

  it("tries again after a failed read", async () => {
    let i = 0;
    const out: string[] = [];
    const poll = new TaskOutputPoll(
      async () => {
        if (i++ === 0) throw new Error("refused");
        return read("ok\n");
      },
      (t) => out.push(t),
      2,
    );
    await until(() => out.length === 1);
    poll.stop();
    expect(out).toEqual(["ok\n"]);
  });
});

describe("outputBlock", () => {
  it("fences the output so its own backticks can't close the block", () => {
    expect(outputBlock(read("a ``` b\n"))).toBe("````\na ``` b\n````");
    expect(outputBlock(read("x", { truncated: true }))).toBe("```\n…\nx\n```");
    expect(outputBlock(read("  \n"))).toBeUndefined();
  });
});

const chunks = (turn: Update[], id: string) =>
  turn
    .filter(
      (u) =>
        u.sessionUpdate === "tool_call_content_chunk" && u.toolCallId === id,
    )
    .map((u) => (u.content as { content: { text: string } }).content.text);

describe("live shell output (replay)", () => {
  it("streams a foreground command's output into its call, then its result", async () => {
    const f = loadFixture("shell-live");
    const h = harness(f);
    const sessionId = await openV2(h);
    const { turn } = await promptV2(h, sessionId);
    const start = turn.find((u) => u.sessionUpdate === "tool_call_update");
    const id = start?.toolCallId as string;
    expect(start?.title).toBe(
      "`for i in 1 2 3; do echo line$i; sleep 2; done`",
    );
    expect(chunks(turn, id).join("")).toBe("line1\nline2\nline3\n");
    const end = turn.find(
      (u) => u.toolCallId === id && u.status === "completed",
    );
    expect(end?.content).toEqual([
      {
        type: "content",
        content: { type: "text", text: "line1\nline2\nline3" },
      },
    ]);
    // the chunks come before the end
    const at = (u?: Update) => turn.indexOf(u as Update);
    const lastChunk = turn.findLast(
      (u) => u.sessionUpdate === "tool_call_content_chunk",
    );
    expect(at(lastChunk)).toBeLessThan(at(end));
    // a foreground command isn't a background task
    expect(
      turn.filter((u) => u.sessionUpdate === "notice").map((u) => u.title),
    ).toEqual([]);
    h.close();
  });

  it("shows a background command's output on its end notice", async () => {
    const f = loadFixture("shell-live");
    const h = harness(f);
    const sessionId = await openV2(h);
    await promptV2(h, sessionId);
    const mark = h.updates.length;
    const { turn } = await promptV2(h, sessionId);
    const started = turn.filter((u) => u.sessionUpdate === "notice");
    expect(started.map((u) => u.title)).toEqual([
      "Running in the background: Print four lines with two-second pauses in background",
    ]);
    // the call ends at once with Claude Code's placeholder; no live output
    expect(
      turn.filter((u) => u.sessionUpdate === "tool_call_content_chunk"),
    ).toEqual([]);
    await until(() =>
      h.updates
        .slice(mark)
        .some(
          (u) =>
            u.sessionUpdate === "notice" &&
            String(u.title).startsWith("Background task completed"),
        ),
    );
    const ended = h.updates
      .slice(mark)
      .find(
        (u) =>
          u.sessionUpdate === "notice" &&
          String(u.title).startsWith("Background task completed"),
      );
    expect(ended?.title).toBe(
      "Background task completed: Print four lines with two-second pauses in background",
    );
    expect(ended?.description).toBe(
      'Background command "Print four lines with two-second pauses in background" completed (exit code 0)\n\n```\nbg1\nbg2\nbg3\nbg4\n\n[exited with code 0]\n```',
    );
    // the background command was read once, after it ended
    const q = h.sdk.sessions[0];
    expect(q?.outputReads.filter((t) => t === "bgnnbb093")).toEqual([
      "bgnnbb093",
    ]);
    // Claude Code's own follow-up turn about it
    await until(() =>
      h.updates
        .slice(mark)
        .some(
          (u) =>
            u.sessionUpdate === "agent_message" ||
            (u.sessionUpdate === "agent_message_chunk" &&
              /background command finished/.test(
                (u.content as { text: string }).text,
              )),
        ),
    );
    // as a turn of its own: running after the prompt's idle, then idle
    // after the follow-up
    const states = () =>
      h.updates
        .slice(mark)
        .map((u, i) => ({ u, i }))
        .filter(({ u }) => u.sessionUpdate === "state_update");
    await until(() => states().length === 4);
    expect(states().map(({ u }) => u.state)).toEqual([
      "running",
      "idle",
      "running",
      "idle",
    ]);
    const followUp = h.updates
      .slice(mark)
      .findIndex(
        (u) =>
          u.sessionUpdate === "agent_message_chunk" &&
          /background command finished/.test(
            (u.content as { text: string }).text,
          ),
      );
    const [, promptIdle, ownRunning, ownIdle] = states();
    expect(ownRunning.i).toBeGreaterThan(promptIdle.i);
    expect(followUp).toBeGreaterThan(ownRunning.i);
    expect(ownIdle.i).toBeGreaterThan(followUp);
    expect(ownIdle.u.stopReason).toBe("end_turn");
    h.close();
  });

  it("leaves output to the result when the SDK can't read it", async () => {
    const f = loadFixture("shell-live");
    const h = harness(f);
    const sessionId = await openV2(h);
    // an SDK whose Query has no getTaskOutput
    const q = () => h.sdk.sessions[0] as unknown as Record<string, unknown>;
    await until(() => Boolean(h.sdk.sessions[0]));
    q().getTaskOutput = undefined;
    const { turn } = await promptV2(h, sessionId);
    expect(
      turn.filter((u) => u.sessionUpdate === "tool_call_content_chunk"),
    ).toEqual([]);
    expect(turn.find((u) => u.status === "completed")?.content).toMatchObject([
      { content: { text: "line1\nline2\nline3" } },
    ]);
    h.close();
  });
});
