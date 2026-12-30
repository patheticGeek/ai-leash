import { Button } from "@astryxdesign/core/Button";
import {
  CommandPaletteFooter,
  CommandPaletteGroup,
  CommandPaletteItem,
  CommandPaletteList,
} from "@astryxdesign/core/CommandPalette";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Popover } from "@astryxdesign/core/Popover";
import { useCombobox } from "@astryxdesign/core/Selector";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Bot, Check, ChevronRight, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { composerControl } from "./composerControl";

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
  // for the agent's connection to come up.
  loading?: boolean;
  // Controlled from outside (rather than the plain internal toggle this
  // started with) so the "/model" local command can pop it open without a
  // real click (`ComposerToolbar`).
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Types into the search for the user (the web demo's script): each new
  // value replaces what's there, and the user can type on from it.
  query?: string;
}

const styles = stylex.create({
  // A long "Agent · model" label truncates rather than crowding the footer.
  trigger: { maxWidth: "16rem" },
  search: { padding: spacingVars["--spacing-2"] },
  // Both columns always show, each scrolling on its own.
  columns: { height: "20rem" },
  providers: { width: "13rem" },
  note: { padding: spacingVars["--spacing-3"] },
  // A row's text takes the row and truncates; its check or chevron keeps
  // its size at the end (as the Ctrl+K palette's rows).
  rowText: { flex: 1, minWidth: 0 },
  rowEnd: { flexShrink: 0 },
  hint: { gap: spacingVars["--spacing-1"] },
});

// How long the pointer rests on a provider row before it's browsed. macOS
// opens a submenu after about this long; long enough to cross a row or two
// on the way to the models, short enough to feel like hover.
const HOVER_DELAY_MS = 150;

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

// Picks "which brain answers" in two columns that are always both shown:
// providers on the left (with `defaultOption` first, where there is one),
// models on the right, under a search box. It works like the Ctrl+K
// palette (Astryx's own `CommandPalette` rows and keys, through the same
// `useCombobox`): focus stays in the search box, Up/Down move through the
// models, Enter picks; Left/Right (or Tab/Shift+Tab) move between
// providers. With no search the right column is the browsed provider's
// models; with one it's every match, grouped by provider, and the left
// column follows the highlighted match. The default row has no models:
// the right column says what it resolves to, and Enter or a click picks
// it.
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
  query: scriptedQuery,
}: ModelPickerPopoverProps) {
  const listboxId = useId();
  const [query, setQuery] = useState("");
  const [browsed, setBrowsed] = useState<string | null>(null);
  const isSearching = query.trim() !== "";
  const providers = filterProviders(groupByProvider(options), query);
  const active = options.find((o) => o.key === activeKey);
  const activeIsDefault =
    defaultOption !== undefined && activeKey === defaultOption.key;
  const showDefault = defaultOption !== undefined && !isSearching;

  // The provider column's rows, top to bottom.
  const rows = [
    ...(showDefault ? [DEFAULT] : []),
    ...providers.map((p) => p.name),
  ];
  // Without a search, the provider browsed: the one moved to, else the
  // picked model's (or the default row, when that's what's picked), else
  // the first.
  const browsedName = [
    browsed,
    activeIsDefault ? DEFAULT : active?.section,
    rows[0],
  ].find((name) => name != null && rows.includes(name));

  // The right column's models, in the order they render.
  const models = isSearching
    ? providers.flatMap((p) => p.models)
    : (providers.find((p) => p.name === browsedName)?.models ?? []);
  const items = models.map((m) => ({ value: m.key }));

  function close() {
    setQuery("");
    setBrowsed(null);
    onOpenChange(false);
  }
  function pick(key: string) {
    onSelect(key);
    close();
  }

  const combobox = useCombobox({
    selectableItems: items,
    isOpen: open,
    onOpen: () => true,
    onClose: close,
    listboxId,
    value: activeKey ?? undefined,
    onSelect: pick,
    hasSearch: true,
  });
  const { setHighlightedIndex } = combobox;
  // Highlights the picked model (else the first) in a new list of models.
  const highlightIn = (list: PickerOption[]) =>
    setHighlightedIndex(
      list.length === 0
        ? -1
        : Math.max(
            0,
            list.findIndex((m) => m.key === activeKey),
          ),
    );
  // On opening, the picked model is the highlighted one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (open) highlightIn(models);
  }, [open]);

  function search(next: string) {
    setQuery(next);
    // A new search highlights its first match.
    const nextModels = next.trim()
      ? filterProviders(groupByProvider(options), next).flatMap((p) => p.models)
      : [];
    setHighlightedIndex(nextModels.length ? 0 : -1);
  }
  // After the effect above, which highlights the picked model on opening.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new query
  useEffect(() => {
    if (!open || !scriptedQuery) return;
    search(scriptedQuery);
    // Closed from outside, it opens on an empty search again.
    return () => setQuery("");
  }, [open, scriptedQuery]);

  const highlighted = models[combobox.highlightedIndex];
  // The provider row shown as current: the browsed one, or with a search,
  // the highlighted match's.
  const currentRow = isSearching ? highlighted?.section : browsedName;

  function browse(name: string) {
    if (isSearching) {
      // Jump to that provider's first match.
      const i = models.findIndex((m) => m.section === name);
      if (i >= 0) setHighlightedIndex(i);
      return;
    }
    setBrowsed(name);
    highlightIn(providers.find((p) => p.name === name)?.models ?? []);
  }
  // Hovering a provider row browses it, after a short pause: a pointer
  // crossing other rows on its way to the models column doesn't flip
  // through them (a menu's submenu delay).
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function hoverProvider(name: string) {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => browse(name), HOVER_DELAY_MS);
  }
  function leaveProvider() {
    clearTimeout(hoverTimer.current);
  }
  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  function step(by: 1 | -1) {
    const i = rows.indexOf(currentRow ?? "");
    const next = rows[(i + by + rows.length) % rows.length];
    if (next !== undefined) browse(next);
  }

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const caretFree = query === "";
    if (
      (e.key === "ArrowRight" && caretFree) ||
      (e.key === "Tab" && !e.shiftKey)
    ) {
      e.preventDefault();
      step(1);
    } else if (
      (e.key === "ArrowLeft" && caretFree) ||
      (e.key === "Tab" && e.shiftKey)
    ) {
      e.preventDefault();
      step(-1);
    } else if (e.key === "Enter" && browsedName === DEFAULT && defaultOption) {
      // The default row has no model to highlight: Enter picks it.
      e.preventDefault();
      pick(defaultOption.key);
    }
  }

  // "Provider > Model", so the same model name from two providers is told apart.
  const tooltip =
    dangerMessage ??
    (active ? `${active.section} > ${triggerLabel}` : undefined);

  const modelRow = (m: PickerOption, i: number) => (
    <CommandPaletteItem
      key={m.key}
      value={m.key}
      id={combobox.getItemId(i)}
      isHighlighted={i === combobox.highlightedIndex}
      isSelected={m.key === activeKey}
      onMouseEnter={() => combobox.onItemMouseEnter(items[i], i)}
      onSelect={() => pick(m.key)}
    >
      <Text maxLines={1} xstyle={styles.rowText}>
        {m.label}
      </Text>
      {m.key === activeKey && (
        <Icon icon={Check} size="sm" xstyle={styles.rowEnd} />
      )}
    </CommandPaletteItem>
  );

  return (
    <Popover
      isOpen={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      isEnabled={!disabled}
      label="Models"
      placement="above"
      alignment="start"
      width="36rem"
      padding={0}
      content={
        <VStack gap={0}>
          <StackItem xstyle={styles.search}>
            <TextInput
              label="Search models"
              isLabelHidden
              size="sm"
              width="100%"
              startIcon={Search}
              placeholder="Search models..."
              value={query}
              onChange={search}
              {...combobox.getFieldProps({ onKeyDown: onSearchKeyDown })}
            />
          </StackItem>
          <Divider />
          <HStack gap={0} xstyle={styles.columns}>
            <StackItem xstyle={styles.providers}>
              <CommandPaletteList label="Agents">
                {showDefault && defaultOption && (
                  <CommandPaletteItem
                    value={DEFAULT}
                    isHighlighted={false}
                    isSelected={currentRow === DEFAULT}
                    onMouseEnter={() => hoverProvider(DEFAULT)}
                    onMouseLeave={leaveProvider}
                    onSelect={() => {
                      setBrowsed(DEFAULT);
                      pick(defaultOption.key);
                    }}
                  >
                    <Text maxLines={1} xstyle={styles.rowText}>
                      {defaultOption.label}
                    </Text>
                    {activeIsDefault && (
                      <Icon icon={Check} size="sm" xstyle={styles.rowEnd} />
                    )}
                  </CommandPaletteItem>
                )}
                {providers.map((p) => (
                  <CommandPaletteItem
                    key={p.name}
                    value={p.name}
                    isHighlighted={false}
                    isSelected={currentRow === p.name}
                    onMouseEnter={() => hoverProvider(p.name)}
                    onMouseLeave={leaveProvider}
                    onSelect={() => browse(p.name)}
                  >
                    <VStack gap={0} xstyle={styles.rowText}>
                      <Text maxLines={1}>{p.name}</Text>
                      <Text type="supporting" size="xsm" color="secondary">
                        {isSearching
                          ? `${p.models.length} ${p.models.length === 1 ? "match" : "matches"}`
                          : providerNote(p)}
                      </Text>
                    </VStack>
                    <Icon
                      icon={ChevronRight}
                      size="sm"
                      color="secondary"
                      xstyle={styles.rowEnd}
                    />
                  </CommandPaletteItem>
                ))}
              </CommandPaletteList>
            </StackItem>
            <Divider orientation="vertical" />
            <StackItem size="fill">
              {!isSearching && browsedName === DEFAULT && defaultOption ? (
                <Text
                  type="supporting"
                  color="secondary"
                  display="block"
                  xstyle={styles.note}
                >
                  {defaultOption.description}
                </Text>
              ) : models.length === 0 ? (
                <Text
                  type="supporting"
                  color="secondary"
                  display="block"
                  xstyle={styles.note}
                >
                  No matches.
                </Text>
              ) : (
                <CommandPaletteList
                  label="Models"
                  {...combobox.getListboxProps()}
                >
                  {isSearching
                    ? providers.map((p) => (
                        <CommandPaletteGroup key={p.name} heading={p.name}>
                          {p.models.map((m) => modelRow(m, models.indexOf(m)))}
                        </CommandPaletteGroup>
                      ))
                    : models.map(modelRow)}
                </CommandPaletteList>
              )}
            </StackItem>
          </HStack>
          <Divider />
          <CommandPaletteFooter>
            <HStack gap={4} vAlign="center">
              <HStack vAlign="center" xstyle={styles.hint}>
                <Kbd keys="up" />
                <Kbd keys="down" />
                Model
              </HStack>
              <HStack vAlign="center" xstyle={styles.hint}>
                <Kbd keys="left" />
                <Kbd keys="right" />
                Provider
              </HStack>
              <HStack vAlign="center" xstyle={styles.hint}>
                <Kbd keys="enter" />
                Select
              </HStack>
              <HStack vAlign="center" xstyle={styles.hint}>
                <Kbd keys="escape" />
                Close
              </HStack>
            </HStack>
          </CommandPaletteFooter>
        </VStack>
      }
    >
      <Button
        {...composerControl}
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
