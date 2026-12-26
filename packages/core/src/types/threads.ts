// What the host API (`generated/host.ts`) leaves open of a thread's prompts:
// the form of an agent, which is the agent's own.

import type {
  ElicitationRequest,
  PermissionRequest,
} from "./generated/host.ts";

// AI Leash's own permission levels, least access first: the same ids as
// our ACP adapters' (Rust's `tools::PermissionLevel`).
export type PermissionLevel = "ask-first" | "auto-review" | "full-access";

export type PermissionRequestPayload = PermissionRequest;

// ACP's `_meta`, with what our adapters add to a form under their own key
// (`QUESTION_*_FIELD`, `acp-core/src/extension.ts`). It's the agent's to fill
// in, so read a field only after checking it.
export interface ElicitationMeta {
  "sh.pgd.ai-leash"?: {
    // On an option: text to show while it's the picked one.
    preview?: string;
    // On a property: the question's topic, `title` being the question.
    header?: string;
    // On a string property: the choice this is the "Other" answer to.
    otherFor?: string;
    // On the schema: the request's `message` says nothing of its own.
    isMessageFiller?: boolean;
  };
  [key: string]: unknown;
}

// One selectable value of an enum-like property (`oneOf`/`anyOf` entry).
export interface ElicitationEnumOption {
  const: string;
  title: string;
  description?: string;
  _meta?: ElicitationMeta;
}

// The subset of JSON Schema an ACP `elicitation/create` form may request —
// mirrors `ElicitationPropertySchema` in the protocol schema. Anything whose
// `type` isn't one of these arrives as the last, open-ended variant.
export type ElicitationPropertySchema =
  | {
      type: "string";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      minLength?: number;
      maxLength?: number;
      pattern?: string;
      format?: "email" | "uri" | "date" | "date-time";
      default?: string;
      enum?: string[];
      oneOf?: ElicitationEnumOption[];
    }
  | {
      type: "number" | "integer";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | {
      type: "boolean";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      default?: boolean;
    }
  | {
      type: "array";
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      minItems?: number;
      maxItems?: number;
      items:
        | { type: "string"; enum: string[] }
        | { anyOf: ElicitationEnumOption[] };
      default?: string[];
    }
  | {
      type: string;
      title?: string;
      description?: string;
      _meta?: ElicitationMeta;
      [key: string]: unknown;
    };

export interface ElicitationSchema {
  type: "object";
  title?: string;
  description?: string;
  properties: Record<string, ElicitationPropertySchema>;
  required?: string[];
  _meta?: ElicitationMeta;
}

// The agent asking the user a structured question mid-turn (ACP
// `elicitation/create`, form mode). `threadId` (a sub-agent's:
// `ownerThreadId`) picks the thread whose composer shows it. Rust passes the schema through as-is, so it's typed here.
export type ElicitationRequestPayload = Omit<ElicitationRequest, "schema"> & {
  schema: ElicitationSchema;
};

export type ElicitationContentValue = string | number | boolean | string[];

export type ElicitationAnswer =
  | { action: "accept"; content: Record<string, ElicitationContentValue> }
  | { action: "decline" }
  | { action: "cancel" };
