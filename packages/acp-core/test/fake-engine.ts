import type {
  ConfigSelect,
  ElicitationAnswer,
  Engine,
  EngineSession,
  PermissionDecision,
  PromptPart,
  SessionHost,
  SessionSetup,
  SessionSummary,
  TurnEnd,
} from "../src/engine.js";
import type { PermissionLevel } from "../src/permission-levels.js";

/** A turn script: emits through `host`, returns how the turn ended. */
export type Script = (
  host: SessionHost,
  ctx: { parts: PromptPart[]; cancelled: Promise<void>; turn: number },
) => Promise<TurnEnd>;

/** An engine with no SDK behind it: each prompt runs the next script. */
export class FakeEngine implements Engine {
  readonly info = { name: "fake", version: "0.0.0" };
  readonly setups: SessionSetup[] = [];
  readonly resumed: string[] = [];
  readonly levels: PermissionLevel[] = [];
  readonly decisions: PermissionDecision[] = [];
  readonly prompts: PromptPart[][] = [];
  cancels = 0;
  readonly answers: ElicitationAnswer[] = [];
  /** The live sessions' `configChanged`, to trigger an update from a test. */
  readonly changed: (() => void)[] = [];
  /** The model option's current value, per session (only with `models`). */
  model = "m1";
  listed: SessionSummary[] = [];

  constructor(
    private readonly scripts: Script[],
    /** Give the engine a model option with these values. */
    private readonly models?: string[],
  ) {}

  private modelOption(current: string): ConfigSelect[] {
    if (!this.models) return [];
    return [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: current,
        options: this.models.map((m) => ({
          value: m,
          name: m.toUpperCase(),
          meta: { efforts: m === "m1" ? ["low", "high"] : null },
        })),
      },
    ];
  }

  async listSessions(filter: { cwd?: string }) {
    return this.listed.filter((s) => !filter.cwd || s.cwd === filter.cwd);
  }

  async createSession(setup: SessionSetup, host: SessionHost) {
    const pick = setup.configPicks?.model;
    if (pick && !this.models?.includes(pick))
      throw new Error(`Unknown model ${pick}`);
    if (pick) this.model = pick;
    this.setups.push(setup);
    return this.session(`fake-${this.setups.length}`, host);
  }

  async resumeSession(id: string, setup: SessionSetup, host: SessionHost) {
    this.setups.push(setup);
    this.resumed.push(id);
    return this.session(id, host);
  }

  private session(sessionId: string, host: SessionHost): EngineSession {
    let turn = 0;
    let cancel = () => {};
    const engine = this;
    const recordingHost: SessionHost = {
      emit: (e) => host.emit(e),
      requestPermission: async (ask) => {
        const d = await host.requestPermission(ask);
        engine.decisions.push(d);
        return d;
      },
      askPermission: async (ask) => {
        const a = await host.askPermission(ask);
        engine.decisions.push(a.decision);
        return a;
      },
      elicit: async (ask) => {
        const a = await host.elicit(ask);
        engine.answers.push(a);
        return a;
      },
      configChanged: () => host.configChanged(),
      permissionLevelChanged: (level) => host.permissionLevelChanged(level),
    };
    this.changed.push(() => host.configChanged());
    return {
      sessionId,
      async prompt(parts) {
        engine.prompts.push(parts);
        const script = engine.scripts[turn % engine.scripts.length];
        if (!script) throw new Error("no script");
        const cancelled = new Promise<void>((r) => {
          cancel = r;
        });
        return script(recordingHost, { parts, cancelled, turn: turn++ });
      },
      async cancel() {
        engine.cancels++;
        cancel();
      },
      async setPermissionLevel(level) {
        engine.levels.push(level);
      },
      ...(engine.models
        ? {
            configOptions: () => engine.modelOption(engine.model),
            async setConfigOption(id: string, value: string) {
              if (id !== "model" || !engine.models?.includes(value))
                throw new Error(`No such model: ${value}`);
              engine.model = value;
            },
          }
        : {}),
      async close() {},
    };
  }
}
