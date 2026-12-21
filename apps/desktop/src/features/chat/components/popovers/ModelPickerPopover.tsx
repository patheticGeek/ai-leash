import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { Popover } from "@astryxdesign/core/Popover";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Bot, Check, ChevronRight, Search } from "lucide-react";
import { type FocusEvent, type KeyboardEvent, useRef, useState } from "react";

export interface PickerOption {
  key: string;
  label: string;
  subtitle: string;
  // The provider this row belongs to — one per provider config/ACP agent
  // (an agent's name, listing that agent's own models beneath it),
  // not per backend kind, so two same-kind configs never get merged into
  // one ambiguous group. The picker's left column lists these.
  section: string;
}

// A "use whatever is set elsewhere" choice (Settings default, the default
// agent): the first row of the provider column. It has no models of its
// own, so the model column shows `description` — what it resolves to —
// instead, and picking the row picks it.
export interface PickerDefault {
  key: string;
  label: string;
  description: string;
}

interface ModelPickerPopoverProps {
  options: PickerOption[];
  defaultOption?: PickerDefault;
  activeKey: string | null;
  onSelect: (key: string) => void;
  triggerLabel: string;
  // Renders the trigger as a danger chip with this as its title — used when
  // the active agent is turned off in Settings.
  dangerMessage?: string | null;
  disabled?: boolean;
  // Shows a spinner in place of the agent icon while a picked model waits
  // for the agent's connection to come up (`useChatSession`'s
  // `modelSwitchPending`).
  loading?: boolean;
  // Controlled from outside (rather than the plain internal toggle this
  // started with) so the "/model" local command can pop it open without a
  // real click — see `ChatComposer.tsx`'s `runLocalCommand`.
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const styles = stylex.create({
  // A long "Agent · model" label truncates rather than crowding the footer.
  trigger: { maxWidth: "16rem" },
  search: { padding: spacingVars["--spacing-2"] },
  // Both columns always show, each scrolling on its own.
  columns: { height: "20rem" },
  providers: { width: "12rem" },
  note: { padding: spacingVars["--spacing-4"] },
});

// The default row's place in the browsed-provider state (no provider is
// named this).
const DEFAULT = "\u0000default";

interface Provider {
  name: string;
  subtitle: string;
  models: PickerOption[];
}

// Providers in first-seen order (`options` is built provider by provider).
function groupByProvider(options: PickerOption[]): Provider[] {
  const byName = new Map<string, Provider>();
  for (const o of options) {
    const p = byName.get(o.section);
    if (p) p.models.push(o);
    else
      byName.set(o.section, {
        name: o.section,
        subtitle: o.subtitle,
        models: [o],
      });
  }
  return [...byName.values()];
}

// Under a provider's name: how many models it lists, or for a provider
// listed alone (its models unknown), where it is ("localhost:11434").
function providerNote(p: Provider): string {
  const models = p.models.filter(
    (m) => m.label !== p.name && m.label !== `${p.name}'s default`,
  );
  if (models.length === 0) return p.subtitle;
  return models.length === 1 ? "1 model" : `${models.length} models`;
}

// With a search, a provider whose name matches keeps all its models;
// otherwise only its matching models, and it's dropped if none match.
function filterProviders(providers: Provider[], query: string): Provider[] {
  const q = query.trim().toLowerCase();
  if (!q) return providers;
  const hit = (s: string) => s.toLowerCase().includes(q);
  return providers.flatMap((p) => {
    if (hit(p.name)) return [p];
    const models = p.models.filter((m) => hit(m.label) || hit(m.subtitle));
    return models.length ? [{ ...p, models }] : [];
  });
}

// Moves focus between the rows of one column (Up/Down) or across to the
// other column (Left/Right); Up from a column's first row goes back to the
// search box.
function moveFocus(
  e: KeyboardEvent,
  columns: (HTMLElement | null)[],
  search: HTMLElement | null,
) {
  const active = document.activeElement;
  const col = columns.findIndex((c) => c?.contains(active));
  if (col === -1) return;
  const rows = (c: HTMLElement | null) =>
    c ? [...c.querySelectorAll<HTMLElement>("button")] : [];
  const here = rows(columns[col]);
  const i = here.indexOf(active as HTMLElement);
  if (e.key === "ArrowDown" && i < here.length - 1) here[i + 1].focus();
  else if (e.key === "ArrowUp")
    i > 0 ? here[i - 1].focus() : search?.querySelector("input")?.focus();
  else if (e.key === "ArrowRight" && col === 0) rows(columns[1])[0]?.focus();
  else if (e.key === "ArrowLeft" && col === 1) {
    const providers = rows(columns[0]);
    (
      providers.find((b) => b.closest("[aria-current=true]")) ?? providers[0]
    )?.focus();
  } else return;
  e.preventDefault();
}

// Picks "which brain answers" in two columns that are always both shown:
// providers on the left (with `defaultOption` first, where there is one),
// the browsed provider's models on the right. Clicking a provider browses
// it; clicking a model picks it and closes. The default row has no models:
// clicking it picks it and the right column says what it resolves to. A
// search box above filters both columns; arrows move between rows and
// columns.
export default function ModelPickerPopover({
  options,
  defaultOption,
  activeKey,
  onSelect,
  triggerLabel,
  dangerMessage,
  disabled,
  loading,
  open,
  onOpenChange,
}: ModelPickerPopoverProps) {
  const [query, setQuery] = useState("");
  const all = groupByProvider(options);
  const providers = filterProviders(all, query);
  const active = options.find((o) => o.key === activeKey);
  const activeIsDefault =
    defaultOption !== undefined && activeKey === defaultOption.key;
  const showDefault = defaultOption !== undefined && !query.trim();

  // The provider browsed in the right column: the one the user clicked,
  // else the active model's (or the default row, when that's what's
  // picked), else the first. Reset each time it opens.
  const [browsed, setBrowsed] = useState<string | null>(null);
  const isShown = (name: string | null | undefined) =>
    name === DEFAULT ? showDefault : providers.some((p) => p.name === name);
  const browsedName = [
    browsed,
    activeIsDefault ? DEFAULT : active?.section,
    showDefault ? DEFAULT : undefined,
    providers[0]?.name,
  ].find(isShown);
  const current = providers.find((p) => p.name === browsedName);

  const searchRef = useRef<HTMLElement>(null);
  const providersRef = useRef<HTMLElement>(null);
  const modelsRef = useRef<HTMLElement>(null);

  function setOpen(next: boolean) {
    if (!next) {
      setQuery("");
      setBrowsed(null);
    }
    onOpenChange(next);
  }
  function pick(key: string) {
    onSelect(key);
    setOpen(false);
  }

  // "Provider > Model", so the same model name from two providers is told apart.
  const tooltip =
    dangerMessage ??
    (active ? `${active.section} > ${triggerLabel}` : undefined);

  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      isEnabled={!disabled}
      label="Models"
      placement="above"
      alignment="start"
      width="34rem"
      padding={0}
      content={
        <VStack gap={0}>
          <StackItem ref={searchRef} xstyle={styles.search}>
            <TextInput
              label="Search models"
              isLabelHidden
              size="sm"
              width="100%"
              type="search"
              startIcon={Search}
              placeholder="Search models..."
              value={query}
              onChange={setQuery}
              onEnter={() => {
                const first = current?.models[0];
                if (first) pick(first.key);
              }}
              onKeyDown={(e) => {
                if (e.key !== "ArrowDown") return;
                e.preventDefault();
                const target = current ? modelsRef : providersRef;
                target.current?.querySelector<HTMLElement>("button")?.focus();
              }}
            />
          </StackItem>
          <Divider />
          <HStack
            gap={0}
            xstyle={styles.columns}
            // Moving focus onto a provider row (arrows, Tab) browses it,
            // as a click does; the default row isn't picked by focus.
            onFocus={(e: FocusEvent) => {
              const rows = [
                ...(providersRef.current?.querySelectorAll("button") ?? []),
              ];
              const i = rows.indexOf(e.target as HTMLButtonElement);
              if (i === -1) return;
              const names = [
                ...(showDefault ? [DEFAULT] : []),
                ...providers.map((p) => p.name),
              ];
              setBrowsed(names[i] ?? null);
            }}
            onKeyDown={(e: KeyboardEvent) =>
              moveFocus(
                e,
                [providersRef.current, modelsRef.current],
                searchRef.current,
              )
            }
          >
            <StackItem
              ref={providersRef}
              isScrollable
              xstyle={styles.providers}
            >
              <List density="compact" edge="padded">
                {showDefault && defaultOption && (
                  <ListItem
                    label={defaultOption.label}
                    isSelected={browsedName === DEFAULT}
                    endContent={
                      activeIsDefault ? (
                        <Icon icon={Check} size="sm" />
                      ) : undefined
                    }
                    // Picks it, and stays open on the note saying what it
                    // resolves to.
                    onClick={() => {
                      setBrowsed(DEFAULT);
                      onSelect(defaultOption.key);
                    }}
                  />
                )}
                {providers.map((p) => (
                  <ListItem
                    key={p.name}
                    label={p.name}
                    description={providerNote(p)}
                    isSelected={browsedName === p.name}
                    endContent={
                      <Icon icon={ChevronRight} size="sm" color="secondary" />
                    }
                    onClick={() => setBrowsed(p.name)}
                  />
                ))}
              </List>
              {providers.length === 0 && !showDefault && (
                <Text
                  type="supporting"
                  color="secondary"
                  display="block"
                  xstyle={styles.note}
                >
                  No matches.
                </Text>
              )}
            </StackItem>
            <Divider orientation="vertical" />
            <StackItem ref={modelsRef} size="fill" isScrollable>
              {browsedName === DEFAULT && defaultOption ? (
                <Text
                  type="supporting"
                  color="secondary"
                  display="block"
                  xstyle={styles.note}
                >
                  {defaultOption.description}
                </Text>
              ) : (
                <List density="compact" edge="padded">
                  {(current?.models ?? []).map((m) => (
                    <ListItem
                      key={m.key}
                      label={m.label}
                      isSelected={m.key === activeKey}
                      endContent={
                        m.key === activeKey ? (
                          <Icon icon={Check} size="sm" />
                        ) : undefined
                      }
                      onClick={() => pick(m.key)}
                    />
                  ))}
                </List>
              )}
            </StackItem>
          </HStack>
        </VStack>
      }
    >
      <Button
        variant={dangerMessage ? "destructive" : "ghost"}
        size="sm"
        label={triggerLabel}
        icon={
          loading ? (
            <Spinner size="sm" aria-label="Connecting" />
          ) : (
            <Bot size={14} />
          )
        }
        tooltip={tooltip}
        isDisabled={disabled}
        xstyle={styles.trigger}
      />
    </Popover>
  );
}
