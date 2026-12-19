import type {
  Engine,
  EngineSession,
  PermissionDecision,
  PromptPart,
  SessionHost,
  SessionSetup,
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

  constructor(private readonly scripts: Script[]) {}

  async createSession(setup: SessionSetup, host: SessionHost) {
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
    };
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
      async close() {},
    };
  }
}
