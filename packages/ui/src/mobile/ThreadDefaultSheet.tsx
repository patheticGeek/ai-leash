import type { ThreadPick, ThreadPickPatch } from "@ai-leash/core/types";
import {
  pickThreadModel,
  threadDefaultNote,
  threadDefaultOffers,
} from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Bot, Gauge, type LucideIcon, Search, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { ThreadDefaultRole } from "../settings/settingsCatalog";
import { findModels, PERMISSIONS } from "./messageOptions";
import { PhoneNote, PhoneRows, PhoneSection, RadioRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import type { SettingsSheet, ThreadDefaultSheetName } from "./settingsSheets";
import {
  type ThreadDefaultAgents,
  threadDefaultValues,
} from "./threadDefaultValues";
import { useLastShown } from "./useLastShown";

const PAGE_TITLES = {
  models: "Model",
  effort: "Effort",
  permission: "Permission",
};
type Page = keyof typeof PAGE_TITLES;

// The page of a thread type's sheet that's open: "rows" is the sheet itself.
function pageOf(sheet: SettingsSheet | null, role: ThreadDefaultRole) {
  if (sheet === role.kind) return "rows";
  return (
    (Object.keys(PAGE_TITLES) as Page[]).find(
      (page) => sheet === `${role.kind}-${page}`,
    ) ?? null
  );
}

// One thread type's defaults, as the message box's options are picked: a row
// for each with what's picked under its name, and a page to pick on.
export function ThreadDefaultSheet({
  role,
  pick,
  agents,
  sheet,
  onSheetChange,
  onChange,
}: {
  role: ThreadDefaultRole;
  pick: ThreadPick;
  agents: ThreadDefaultAgents;
  sheet: SettingsSheet | null;
  onSheetChange: OnSheetChange<SettingsSheet>;
  onChange: (patch: ThreadPickPatch) => void;
}) {
  const open = pageOf(sheet, role);
  const shown = useLastShown(open);
  const page = shown === "rows" ? null : shown;

  // The search begins empty each time.
  const [query, setQuery] = useState("");
  const isSearching = open === "models";
  const [wasSearching, setWasSearching] = useState(isSearching);
  if (isSearching !== wasSearching) {
    setWasSearching(isSearching);
    if (isSearching) setQuery("");
  }

  const { effort, modes } = threadDefaultOffers(
    pick,
    agents.offered,
    agents.defaultAgent?.id,
  );
  const values = threadDefaultValues(pick, agents);
  const change = (patch: ThreadPickPatch) => {
    onChange(patch);
    onSheetChange(null);
  };
  const rows: { id: Page; icon: LucideIcon; value: string }[] = [
    { id: "models", icon: Bot, value: values.model },
    ...(values.effort
      ? [{ id: "effort" as const, icon: Gauge, value: values.effort }]
      : []),
    { id: "permission", icon: ShieldCheck, value: values.permission },
  ];
  const note = threadDefaultNote(role.kind, pick);

  return (
    <PhoneSheet
      isOpen={open !== null}
      onClose={() => onSheetChange(null, true)}
      title={page ? PAGE_TITLES[page] : role.title}
      onBack={page ? () => onSheetChange(null) : undefined}
      height={page === "models" ? "tall" : "hug"}
      top={
        page === "models" && (
          <TextInput
            label="Search models"
            isLabelHidden
            width="100%"
            placeholder="Search models"
            startIcon={<Icon icon={Search} size="md" />}
            hasClear
            value={query}
            onChange={setQuery}
          />
        )
      }
    >
      {page === null && (
        <>
          <PhoneNote>{role.description}</PhoneNote>
          <PhoneRows
            label={role.title}
            rows={rows.map(({ id, icon, value }) => ({
              id,
              icon,
              label: `${PAGE_TITLES[id]}: ${value}`,
              title: PAGE_TITLES[id],
              description: value,
              descriptionLines: 1,
              hasChevron: true,
            }))}
            onActivate={(id) =>
              onSheetChange(`${role.kind}-${id}` as ThreadDefaultSheetName)
            }
          />
          {note && <PhoneNote>{note}</PhoneNote>}
        </>
      )}
      {page === "models" && (
        <Models
          pick={pick}
          agents={agents}
          query={query.trim()}
          onPick={(agent, model) => change(pickThreadModel(pick, agent, model))}
        />
      )}
      {page === "effort" && (
        <RadioRows
          label="Effort"
          rows={[{ value: "", name: "Default effort" }, ...(effort ?? [])]}
          value={pick.effort ?? ""}
          onChange={(value) => change({ effort: value || null })}
        />
      )}
      {page === "permission" &&
        (modes ? (
          <RadioRows
            label="Permission"
            rows={[
              {
                value: "",
                name: "Default mode",
                description: "The agent's own starting mode",
              },
              ...modes,
            ]}
            value={pick.mode ?? ""}
            onChange={(value) => change({ mode: value || null })}
          />
        ) : (
          <RadioRows
            label="Permission"
            rows={PERMISSIONS}
            value={pick.permission ?? "ask_first"}
            onChange={(value) =>
              change({ permission: value as ThreadPick["permission"] })
            }
          />
        ))}
    </PhoneSheet>
  );
}

// The default agent, then every model of every agent that can answer, or those
// with `query` in them.
function Models({
  pick,
  agents,
  query,
  onPick,
}: {
  pick: ThreadPick;
  agents: ThreadDefaultAgents;
  query: string;
  // No agent: the default one. No model: the agent's own default.
  onPick: (agent: string | null, model: string | null) => void;
}) {
  const isNamed = (name: string) =>
    name.toLowerCase().includes(query.toLowerCase());
  const found = findModels(agents.offered, query).filter(
    (agent) => !query || agent.models.length > 0 || isNamed(agent.name),
  );
  const name = agents.defaultAgent?.name ?? "none set";
  return (
    <>
      {(!query || isNamed("Default agent")) && (
        <RadioRows
          label="Default agent"
          rows={[
            {
              value: "default",
              name: "Default agent",
              description: `Starts with the default agent, ${name}, on its default model.`,
            },
          ]}
          value={pick.agent ? undefined : "default"}
          onChange={() => onPick(null, null)}
        />
      )}
      {found.map((agent) => (
        <PhoneSection key={agent.id} title={agent.name}>
          <RadioRows
            label={agent.name}
            rows={[
              {
                value: "",
                name:
                  agent.models.length > 0
                    ? `${agent.name}'s default`
                    : agent.name,
              },
              ...agent.models,
            ]}
            value={pick.agent === agent.id ? (pick.model ?? "") : undefined}
            onChange={(model) => onPick(agent.id, model || null)}
          />
        </PhoneSection>
      ))}
    </>
  );
}
