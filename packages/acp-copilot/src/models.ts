import type {
  ConfigPreview,
  ConfigSelect,
  SettingAvailability,
} from "@ai-leash/acp-core";
import type { Model as ModelInfo } from "@microsoft/copilot-sdk";

/** Config ids of the engine's own options (ours, the same in every adapter). */
export const MODEL_CONFIG_ID = "model";
export const EFFORT_CONFIG_ID = "effort";

/**
 * One catalog model, as far as the pickers need it. Reasoning effort is
 * `available` with the levels the catalog lists, `unavailable` when the
 * catalog says the model has none (`supports.reasoningEffort: false`), and
 * `unknown` when it doesn't say (the synthetic `auto` model's `supports` is
 * `{}` in the recorded catalog). Unknown is never shown as either.
 */
export interface CatalogModel {
  id: string;
  name: string;
  effort: SettingAvailability;
  efforts: string[];
  defaultEffort?: string;
  /** Premium-request multiplier, from the session's selection policy only. */
  multiplier?: number;
}

export function fromSdk(m: ModelInfo): CatalogModel {
  const levels = m.supportedReasoningEfforts ?? [];
  const says = m.capabilities?.supports?.reasoningEffort;
  return {
    id: m.id,
    name: m.name || m.id,
    effort: levels.length
      ? "available"
      : says === false
        ? "unavailable"
        : "unknown",
    efforts: levels,
    ...(m.defaultReasoningEffort
      ? { defaultEffort: m.defaultReasoningEffort }
      : {}),
  };
}

/**
 * The catalog the pickers offer: models whose policy isn't `disabled` (a
 * disabled model fails when used).
 */
export function catalogFrom(models: readonly ModelInfo[]): CatalogModel[] {
  return models.filter((m) => m.policy?.state !== "disabled").map(fromSdk);
}

/** The session's selection policy entry, where the SDK has one. */
export interface PolicyEntry {
  modelId: string;
  multiplier: number;
  reasoningEfforts: string[];
  defaultReasoningEffort?: string;
}

/**
 * Folds `rpc.model.getSelectionPolicy()` into the catalog: the premium
 * multiplier (not in `listModels()`, probed) and the efforts the model
 * permits *now*, which win over the catalog's. An empty effort list from
 * the policy makes a model's effort `unavailable` only when the catalog
 * didn't list any either.
 */
export function withPolicy(
  catalog: CatalogModel[],
  policy: readonly PolicyEntry[],
): CatalogModel[] {
  const byId = new Map(policy.map((p) => [p.modelId, p]));
  return catalog.map((m) => {
    const p = byId.get(m.id);
    if (!p) return m;
    const efforts = p.reasoningEfforts.length ? p.reasoningEfforts : m.efforts;
    return {
      ...m,
      multiplier: p.multiplier,
      efforts,
      effort: efforts.length
        ? "available"
        : m.effort === "unknown"
          ? "unknown"
          : "unavailable",
      ...(p.defaultReasoningEffort
        ? { defaultEffort: p.defaultReasoningEffort }
        : {}),
    };
  });
}

const EFFORT_NAMES: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

function multiplierText(x: number): string {
  return `${x}× premium requests`;
}

/** The model picker. `meta.effort`/`meta.efforts` per choice let a client preview combinations. */
export function modelOption(
  catalog: CatalogModel[],
  current: string,
): ConfigSelect {
  const choices = catalog.some((m) => m.id === current)
    ? catalog
    : [
        // The session runs a model the catalog doesn't list (yet): keep it
        // selectable rather than showing a value that isn't an option.
        { id: current, name: current, effort: "unknown" as const, efforts: [] },
        ...catalog,
      ];
  return {
    id: MODEL_CONFIG_ID,
    name: "Model",
    category: "model",
    currentValue: current,
    options: choices.map((m) => ({
      value: m.id,
      name: m.name,
      ...(m.multiplier !== undefined
        ? { description: multiplierText(m.multiplier) }
        : {}),
      meta: {
        effort: m.effort,
        ...(m.effort === "available" ? { efforts: m.efforts } : {}),
        // Auto: the runtime picks the model, each turn its own.
        ...(m.id === RUNTIME_DEFAULT_MODEL ? { picksModel: true } : {}),
      },
    })),
  };
}

/** The effort picker for `model`, or none when it has no (known) effort. */
export function effortOption(
  model: CatalogModel | undefined,
  current: string | undefined,
): ConfigSelect | undefined {
  if (model?.effort !== "available") return undefined;
  const value =
    current && model.efforts.includes(current)
      ? current
      : (model.defaultEffort ?? model.efforts[0]);
  if (!value) return undefined;
  return {
    id: EFFORT_CONFIG_ID,
    name: "Effort",
    category: "thought_level",
    currentValue: value,
    options: model.efforts.map((e) => ({
      value: e,
      name: EFFORT_NAMES[e] ?? e,
    })),
  };
}

/**
 * The model a new session starts on when none is picked: recorded runs
 * that passed no model all started on `auto` (`session.start.selectedModel`
 * in `runs/copilot-10/11/12-*`). That's the runtime's choice, so it is
 * only assumed before a session exists; the session's real model is read
 * back with `rpc.model.getCurrent()`.
 */
export const RUNTIME_DEFAULT_MODEL = "auto";

export function assumedDefault(catalog: CatalogModel[]): string | undefined {
  return (
    catalog.find((m) => m.id === RUNTIME_DEFAULT_MODEL)?.id ?? catalog[0]?.id
  );
}

/** Validated picks: the model and effort a session should be created with. */
export interface Picks {
  model?: string;
  effort?: string;
}

/**
 * Checks `picks` against the catalog. Unknown option ids, unknown models,
 * and effort levels the model doesn't list are rejected (the SDK accepts a
 * bad effort on a live session and only fails the next turn: probed), as is
 * an effort for a model whose effort support is unknown.
 */
export function checkPicks(
  catalog: CatalogModel[],
  picks: Record<string, string>,
): { picks: Picks; rejected: ConfigPreview["rejected"] } {
  const rejected: ConfigPreview["rejected"] = [];
  const out: Picks = {};
  for (const [id, value] of Object.entries(picks)) {
    if (id === MODEL_CONFIG_ID) {
      if (catalog.some((m) => m.id === value)) out.model = value;
      else rejected.push({ id, value, reason: `No model ${value}` });
    } else if (id !== EFFORT_CONFIG_ID)
      rejected.push({ id, value, reason: `No option ${id}` });
  }
  const effort = picks[EFFORT_CONFIG_ID];
  if (effort !== undefined) {
    const model = catalog.find(
      (m) => m.id === (out.model ?? assumedDefault(catalog)),
    );
    const why = effortProblem(model, effort);
    if (why)
      rejected.push({ id: EFFORT_CONFIG_ID, value: effort, reason: why });
    else out.effort = effort;
  }
  return { picks: out, rejected };
}

export function effortProblem(
  model: CatalogModel | undefined,
  effort: string,
): string | undefined {
  if (!model) return "No model to set an effort for";
  if (model.effort === "unknown")
    return `${model.name}'s effort levels aren't known before a session runs`;
  if (model.effort === "unavailable")
    return `${model.name} has no effort setting`;
  if (!model.efforts.includes(effort))
    return `${model.name} has no effort level ${effort}`;
  return undefined;
}

/** `config/preview`: the options and availability for `picks`, no session made. */
export function preview(
  catalog: CatalogModel[],
  picks: Record<string, string>,
): ConfigPreview {
  const checked = checkPicks(catalog, picks);
  const modelId = checked.picks.model ?? assumedDefault(catalog);
  const model = catalog.find((m) => m.id === modelId);
  const options: ConfigSelect[] = [];
  if (modelId) options.push(modelOption(catalog, modelId));
  const effort = effortOption(model, checked.picks.effort);
  if (effort) options.push(effort);
  return {
    options,
    availability: {
      [MODEL_CONFIG_ID]: catalog.length ? "available" : "unavailable",
      [EFFORT_CONFIG_ID]: model?.effort ?? "unknown",
    },
    rejected: checked.rejected,
  };
}
