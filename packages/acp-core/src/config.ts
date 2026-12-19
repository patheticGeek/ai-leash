import type * as acp1 from "@agentclientprotocol/sdk";
import type * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type { ConfigSelect } from "./engine.js";
import { EXT_NAMESPACE } from "./extension.js";
import {
  PERMISSION_LEVEL_CONFIG_ID,
  type PermissionLevel,
  permissionLevelSelect,
} from "./permission-levels.js";

/** The permission level as a `ConfigSelect`, like any engine option. */
export function permissionLevelOption(level: PermissionLevel): ConfigSelect {
  const s = permissionLevelSelect(level);
  return {
    id: PERMISSION_LEVEL_CONFIG_ID,
    name: s.name,
    description: s.description,
    category: s.category,
    currentValue: s.currentValue,
    options: s.options.map((o) => ({ ...o })),
  };
}

function ours(meta: Record<string, unknown> | undefined) {
  return meta ? { _meta: { [EXT_NAMESPACE]: meta } } : {};
}

function body(c: ConfigSelect) {
  return {
    type: "select" as const,
    name: c.name,
    ...(c.description ? { description: c.description } : {}),
    ...(c.category ? { category: c.category } : {}),
    currentValue: c.currentValue,
    options: c.options.map((o) => ({
      value: o.value,
      name: o.name,
      ...(o.description ? { description: o.description } : {}),
      ...ours(o.meta),
    })),
    ...ours(c.meta),
  };
}

export function toV2Options(cs: ConfigSelect[]): acp2.SessionConfigOption[] {
  return cs.map((c) => ({ configId: c.id, ...body(c) }));
}

export function toV1Options(cs: ConfigSelect[]): acp1.SessionConfigOption[] {
  return cs.map((c) => ({ id: c.id, ...body(c) }));
}
