import { describe, expect, it } from "vitest";
import {
  parseScenario,
  ScenarioError,
  sceneDuration,
  stepEnd,
  typingMs,
} from "./scenario.ts";

const valid = () => ({
  version: 2,
  title: "Demo",
  scenes: [
    {
      id: "fix",
      title: "Fix a bug",
      thread: { id: "t", title: "Fix the parser", agent: "Claude Code" },
      sideThreads: [{ id: "side", title: "Ask" }],
      board: [{ id: "c1", number: 1, title: "Parser", status: "todo" }],
      steps: [
        { at: 900, kind: "event", event: { type: "done", payload: null } },
        { at: 0, kind: "user", action: { type: "type", text: "Fix it" } },
        { at: 200, kind: "user", action: { type: "send" } },
        { at: 200, kind: "event", event: { type: "chunk", payload: "On it" } },
        {
          at: 300,
          kind: "event",
          event: {
            type: "sub_agent_start",
            payload: {
              callId: "c",
              threadId: "sub",
              description: "d",
              prompt: "p",
              model: "m",
            },
          },
        },
        {
          at: 400,
          kind: "event",
          thread: "sub",
          event: { type: "chunk", payload: "Sub" },
        },
        {
          at: 500,
          kind: "user",
          action: { type: "move_card", card: "c1", to: "done" },
        },
        {
          at: 600,
          kind: "user",
          action: { type: "open_side_thread", thread: "side" },
        },
      ],
    },
  ],
});

// The error `parseScenario` throws for `json`, as `path: message`.
function errorFor(json: unknown): string {
  try {
    parseScenario(json);
  } catch (e) {
    expect(e).toBeInstanceOf(ScenarioError);
    return (e as Error).message;
  }
  throw new Error("parsed");
}

describe("parseScenario", () => {
  it("accepts a valid scenario, its steps in order of time", () => {
    const scenario = parseScenario(valid());
    expect(scenario.scenes[0].steps.map((s) => s.at)).toEqual([
      0, 200, 200, 300, 400, 500, 600, 900,
    ]);
    // Steps at the same time keep the file's order.
    expect(scenario.scenes[0].steps[1].kind).toBe("user");
    expect(scenario.scenes[0].steps[2].kind).toBe("event");
  });

  it("survives a round trip through JSON", () => {
    const scenario = parseScenario(valid());
    expect(parseScenario(JSON.parse(JSON.stringify(scenario)))).toEqual(
      scenario,
    );
  });

  it("names the version it can't read", () => {
    expect(errorFor({ ...valid(), version: 1 })).toBe(
      "version: unsupported version 1, expected 2",
    );
    expect(errorFor("nope")).toBe('scenario: expected an object, got "nope"');
  });

  it("says where a step is wrong", () => {
    const bad = (mutate: (s: ReturnType<typeof valid>) => void) => {
      const json = valid();
      mutate(json);
      return errorFor(json);
    };
    expect(bad((j) => (j.scenes = []))).toBe(
      "scenes: expected at least one scene",
    );
    expect(
      bad((j) => {
        j.scenes[0].steps[3] = {
          at: 1,
          kind: "event",
          event: { type: "chunkk", payload: "x" },
        };
      }),
    ).toBe('scenes[0].steps[3].event.type: unknown event type "chunkk"');
    expect(
      bad((j) => {
        j.scenes[0].steps[3] = {
          at: 1,
          kind: "event",
          event: { type: "chunk", payload: 5 as never },
        };
      }),
    ).toBe("scenes[0].steps[3].event.payload: expected string, got 5");
    expect(
      bad((j) => {
        j.scenes[0].steps[3] = {
          at: 1,
          kind: "event",
          event: { type: "tool_result", payload: { callId: "x" } as never },
        };
      }),
    ).toBe(
      "scenes[0].steps[3].event.payload.result: expected string, got undefined",
    );
    expect(
      bad((j) => {
        j.scenes[0].steps[0].at = "0" as never;
      }),
    ).toBe('scenes[0].steps[0].at: expected a number, got "0"');
    expect(
      bad((j) => {
        j.scenes[0].steps[0].kind = "click";
      }),
    ).toBe('scenes[0].steps[0].kind: expected "event" or "user", got "click"');
    expect(
      bad((j) => {
        j.scenes[0].steps[1] = {
          at: 0,
          kind: "user",
          action: { type: "dance" } as never,
        };
      }),
    ).toMatch(/^scenes\[0\]\.steps\[1\]\.action\.type: unknown action "dance"/);
  });

  it("checks what steps refer to", () => {
    const bad = (step: object) => {
      const json = valid();
      json.scenes[0].steps.push(step as never);
      return errorFor(json);
    };
    expect(
      bad({
        at: 0,
        kind: "user",
        action: { type: "move_card", card: "c9", to: "done" },
      }),
    ).toBe(
      'scenes[0].steps[8].action.card: no card "c9" on the scene\'s board',
    );
    expect(
      bad({
        at: 0,
        kind: "user",
        action: { type: "open_side_thread", thread: "x" },
      }),
    ).toBe('scenes[0].steps[8].action.thread: no side thread "x" in the scene');
    expect(
      bad({
        at: 0,
        kind: "event",
        thread: "ghost",
        event: { type: "done", payload: null },
      }),
    ).toBe(
      'scenes[0].steps[8].thread: no thread or sub-agent "ghost" in the scene',
    );
    expect(
      bad({
        at: 0,
        kind: "event",
        thread: "sub",
        event: { type: "title", payload: "Sub" },
      }),
    ).toBe(
      "scenes[0].steps[8].thread: a sub-agent's thread takes no title events",
    );
    expect(
      bad({ at: 0, kind: "user", thread: "sub", action: { type: "send" } }),
    ).toBe('scenes[0].steps[8].thread: no thread "sub" in the scene');
  });

  it("checks the threads a step mentions and opens", () => {
    const withAction = (action: object) => {
      const json = valid();
      json.scenes[0].steps.push({ at: 0, kind: "user", action } as never);
      return json;
    };
    const at = "scenes[0].steps[8].action";
    const main = valid().scenes[0].thread.id;
    for (const action of [
      { type: "mention_thread", mention: "side" },
      { type: "open_thread", thread: "side" },
      { type: "open_thread", thread: null },
      { type: "pick_choice", message: "Go with A" },
    ]) {
      expect(() => parseScenario(withAction(action))).not.toThrow();
    }
    expect(errorFor(withAction({ type: "mention_thread", mention: "x" }))).toBe(
      `${at}.mention: no thread "x" in the scene`,
    );
    expect(
      errorFor(withAction({ type: "mention_thread", mention: main })),
    ).toBe(`${at}.mention: a thread can't mention itself`);
    expect(
      errorFor(withAction({ type: "mention_thread", mention: "side", ms: 0 })),
    ).toBe(`${at}.ms: must be > 0`);
    expect(errorFor(withAction({ type: "open_thread", thread: "x" }))).toBe(
      `${at}.thread: no thread "x" in the scene`,
    );
    expect(errorFor(withAction({ type: "pick_choice" }))).toBe(
      `${at}.message: expected a string, got undefined`,
    );
  });

  it("checks a started task and a review comment", () => {
    const bad = (action: object) => {
      const json = valid();
      json.scenes[0].steps.push({ at: 0, kind: "user", action } as never);
      return errorFor(json).replace("scenes[0].steps[8].action.", "");
    };
    expect(bad({ type: "start_task", card: "c9", thread: "side" })).toBe(
      'card: no card "c9" on the scene\'s board',
    );
    expect(bad({ type: "start_task", card: "c1", thread: "x" })).toBe(
      'thread: no thread "x" in the scene',
    );
    expect(bad({ type: "open_work" })).toBe("open: expected a boolean");
    expect(bad({ type: "open_handoff" })).toBe("open: expected a boolean");
    expect(bad({ type: "pick_model", agent: "Antigravity" })).toBe(
      "model: expected a string, got undefined",
    );
    expect(bad({ type: "open_model_picker", query: 1 })).toBe(
      "query: expected a string, got 1",
    );
    expect(bad({ type: "open_diff" })).toBe(
      "path: expected a string, got undefined",
    );
    const comment = { type: "write_comment", path: "a.ts", text: "Why?" };
    expect(bad({ ...comment, startLine: 0 })).toBe(
      "startLine: expected a line number ≥ 1, got 0",
    );
    expect(bad({ ...comment, startLine: 4, endLine: 3 })).toBe(
      "endLine: expected a line number ≥ 4, got 3",
    );
  });

  it("checks a card's optional fields", () => {
    const withCard = (extra: object) => {
      const json = valid();
      Object.assign(json.scenes[0].board[0], extra);
      return json;
    };
    const full = { priority: "high", size: "m", epic: "e1", thread: "side" };
    expect(parseScenario(withCard(full)).scenes[0].board?.[0]).toMatchObject(
      full,
    );
    expect(errorFor(withCard({ priority: "huge" }))).toBe(
      'scenes[0].board[0].priority: expected one of urgent, high, medium, low, got "huge"',
    );
    expect(errorFor(withCard({ thread: "x" }))).toBe(
      'scenes[0].board[0].thread: no thread "x" in the scene',
    );
  });

  it("checks the tabs a scene's messages mention", () => {
    const withTabs = (tabs: unknown) => {
      const json = valid();
      Object.assign(json.scenes[0], { tabs });
      return json;
    };
    const tab = { id: "terminal:1", kind: "terminal", title: "Dev server" };
    expect(parseScenario(withTabs([tab])).scenes[0].tabs).toEqual([tab]);
    expect(errorFor(withTabs({}))).toBe("scenes[0].tabs: expected an array");
    expect(errorFor(withTabs([{ ...tab, kind: "file" }]))).toContain(
      "scenes[0].tabs[0].kind: expected one of terminal, browser",
    );
    expect(errorFor(withTabs([{ id: "a", kind: "browser" }]))).toContain(
      "scenes[0].tabs[0].title: expected a string",
    );
  });

  it("rejects a scene id used twice", () => {
    const json = valid();
    json.scenes.push(valid().scenes[0]);
    expect(errorFor(json)).toBe('scenes[1].id: scene "fix" appears twice');
  });
});

describe("timing", () => {
  it("typing takes its characters at its speed", () => {
    expect(typingMs({ text: "abcd", cps: 4 })).toBe(1000);
    expect(typingMs({ text: "x".repeat(40) })).toBe(1000);
  });

  it("a comment is typed too", () => {
    const action = {
      type: "write_comment",
      path: "a.ts",
      startLine: 1,
      text: "abcd",
      cps: 4,
    } as const;
    expect(stepEnd({ at: 100, kind: "user", action })).toBe(1100);
  });

  it("a scene lasts until its last step is over, or its duration", () => {
    const scene = parseScenario(valid()).scenes[0];
    expect(sceneDuration(scene)).toBe(900);
    expect(sceneDuration({ ...scene, duration: 2000 })).toBe(2000);
    expect(
      sceneDuration({
        ...scene,
        steps: [
          {
            at: 950,
            kind: "user",
            action: { type: "type", text: "ab", cps: 2 },
          },
        ],
      }),
    ).toBe(1950);
  });
});
