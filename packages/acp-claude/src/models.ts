import {
  type ConfigPreview,
  type ConfigSelect,
  InvalidParamsError,
  type SettingAvailability,
} from "@ai-leash/acp-core";
import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";

/** Config ids of the engine's own options (ours, the same in every adapter). */
export const MODEL_CONFIG_ID = "model";
export const EFFORT_CONFIG_ID = "effort";

/**
 * The model a session starts on when nothing is picked: the catalog's
 * `default` row ("Default (recommended)", recorded in
 * `runs/claude-05-models-*`), which is Claude Code's own choice.
 */
export const DEFAULT_MODEL = "default";

/**
 * The effort choice that sets nothing: Claude Code then uses its own
 * default for the model. The SDK doesn't say which level that is (the
 * model rows list levels, not a default; `claude-config.md` §5), so it is
 * shown as "Default" rather than as a guessed level.
 */
export const DEFAULT_EFFORT = "default";

/**
 * One catalog model, as far as the pickers need it. Effort is `available`
 * with the levels the row lists (`supportsEffort` + `supportedEffortLevels`),
 * `unavailable` when the row says it has none (`supportsEffort: false`) and
 * `unknown` when the row doesn't say (the recorded legacy
 * `claude-haiku-4-5-20251001` row has no effort fields at all). Auto mode
 * (the Auto-review level) is likewise `supportsAutoMode`, or unknown.
 */
export interface CatalogModel {
  id: string;
  name: string;
  description?: string;
  /** The concrete model an alias stands for (`resolvedModel`). */
  resolved?: string;
  effort: SettingAvailability;
  efforts: string[];
  autoMode: SettingAvailability;
}

export function fromSdk(m: ModelInfo): CatalogModel {
  const row = m as ModelInfo & { resolvedModel?: string };
  const levels = row.supportedEffortLevels ?? [];
  return {
    id: row.value,
    // Claude Code calls this row "Default (recommended)"; it picks the
    // model itself, which the pickers everywhere else call Auto.
    name: row.value === DEFAULT_MODEL ? "Auto" : row.displayName || row.value,
    ...(row.description ? { description: row.description } : {}),
    ...(row.resolvedModel ? { resolved: row.resolvedModel } : {}),
    effort:
      row.supportsEffort && levels.length
        ? "available"
        : row.supportsEffort === false
          ? "unavailable"
          : "unknown",
    efforts: row.supportsEffort ? [...levels] : [],
    autoMode:
      row.supportsAutoMode === true
        ? "available"
        : row.supportsAutoMode === false
          ? "unavailable"
          : "unknown",
  };
}

export function catalogFrom(models: readonly ModelInfo[]): CatalogModel[] {
  return models.map(fromSdk);
}

export function modelOption(
  catalog: CatalogModel[],
  current: string,
  effective?: string,
): ConfigSelect {
  return {
    id: MODEL_CONFIG_ID,
    name: "Model",
    category: "model",
    currentValue: current,
    options: catalog.map((m) => ({
      value: m.id,
      name: m.name,
      ...(m.description ? { description: m.description } : {}),
      meta: {
        efforts: m.effort === "available" ? m.efforts : null,
        effort: m.effort,
        autoMode: m.autoMode,
        ...(m.resolved ? { resolvedModel: m.resolved } : {}),
        // Default: Claude Code picks the model (its recommended one).
        ...(m.id === DEFAULT_MODEL ? { picksModel: true } : {}),
      },
    })),
    // What was asked for is `currentValue`; the model that actually
    // answered (an alias resolved, or a fallback) once one has.
    ...(effective ? { meta: { effectiveModel: effective } } : {}),
  };
}

/** The effort option, for a model whose levels are known; else none. */
export function effortOption(
  model: CatalogModel | undefined,
  current: string | undefined,
): ConfigSelect | undefined {
  if (model?.effort !== "available") return undefined;
  return {
    id: EFFORT_CONFIG_ID,
    name: "Effort",
    category: "thought_level",
    currentValue:
      current && model.efforts.includes(current) ? current : DEFAULT_EFFORT,
    options: [
      {
        value: DEFAULT_EFFORT,
        name: "Default",
        description: "Claude Code's default for this model",
      },
      ...model.efforts.map((e) => ({ value: e, name: label(e) })),
    ],
  };
}

function label(effort: string): string {
  if (effort === "xhigh") return "Extra high";
  return effort.charAt(0).toUpperCase() + effort.slice(1);
}

/** Why `effort` can't be set on `model`, or undefined when it can. */
export function effortProblem(
  model: CatalogModel | undefined,
  effort: string,
): string | undefined {
  if (!model) return "No model is selected";
  if (effort === DEFAULT_EFFORT) return undefined;
  if (model.effort === "unavailable")
    return `${model.name} has no effort levels`;
  if (model.effort === "unknown")
    return `Claude Code doesn't say which effort levels ${model.name} has`;
  if (!model.efforts.includes(effort))
    return `${model.name} has no effort ${effort}`;
  return undefined;
}

/** Initial picks, split into what applies and what doesn't. */
export function checkPicks(
  catalog: CatalogModel[],
  picks: Record<string, string>,
): {
  picks: { model?: string; effort?: string };
  rejected: ConfigPreview["rejected"];
} {
  const rejected: ConfigPreview["rejected"] = [];
  const out: { model?: string; effort?: string } = {};
  for (const [id, value] of Object.entries(picks)) {
    if (id === MODEL_CONFIG_ID) {
      if (catalog.some((m) => m.id === value)) out.model = value;
      else rejected.push({ id, value, reason: `No model ${value}` });
    } else if (id !== EFFORT_CONFIG_ID)
      rejected.push({ id, value, reason: `No option ${id}` });
  }
  const effort = picks[EFFORT_CONFIG_ID];
  if (effort !== undefined) {
    const model = catalog.find((m) => m.id === (out.model ?? DEFAULT_MODEL));
    const problem = effortProblem(model, effort);
    if (problem)
      rejected.push({ id: EFFORT_CONFIG_ID, value: effort, reason: problem });
    else if (effort !== DEFAULT_EFFORT) out.effort = effort;
  }
  return { picks: out, rejected };
}

export function rejectPicks(rejected: ConfigPreview["rejected"]): void {
  if (rejected.length)
    throw new InvalidParamsError(rejected.map((r) => r.reason).join("; "));
}

/** What a new session would offer after `picks` (no session involved). */
export function preview(
  catalog: CatalogModel[],
  picks: Record<string, string>,
): ConfigPreview {
  const { picks: ok, rejected } = checkPicks(catalog, picks);
  const current = ok.model ?? DEFAULT_MODEL;
  const model = catalog.find((m) => m.id === current);
  const effort = effortOption(model, ok.effort);
  return {
    options: [modelOption(catalog, current), ...(effort ? [effort] : [])],
    availability: {
      [MODEL_CONFIG_ID]: "available",
      [EFFORT_CONFIG_ID]: model?.effort ?? "unknown",
    },
    rejected,
  };
}
