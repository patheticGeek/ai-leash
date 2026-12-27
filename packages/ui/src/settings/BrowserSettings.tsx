import { parseAllowedSite } from "@ai-leash/core/text";
import type { BrowserOwner, BrowserProgram } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { Item } from "@astryxdesign/core/Item";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AppWindow, Eraser, Globe, ShieldCheck, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { RowFrame } from "../primitives/RowFrame";
import { rowFocusStyles } from "../primitives/rowActions";
import { openRowMenu, useRowList } from "../primitives/useRowList";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";

export interface BrowserSettingsProps {
  /** The browser that pages open in; null when there's none, undefined until
   * that's known. */
  program: BrowserProgram | null | undefined;
  /** `Preferences.browserProgram`. */
  programPath: string;
  onProgramPath: (path: string) => void;
  /** `Preferences.browserAllowedSites`. */
  sites: string[];
  /** Saves the list and resolves to it as it was kept: normalised, sorted,
   * without what isn't a site. */
  onSave: (sites: string[]) => Promise<string[]>;
  onClearData: (owner: BrowserOwner) => Promise<void>;
}

// Settings > Browser: what the browser tab runs in, the sites it may open, and
// its data.
export function BrowserSettings({
  program,
  programPath,
  onProgramPath,
  sites,
  onSave,
  onClearData,
}: BrowserSettingsProps) {
  return (
    <VStack gap={5}>
      <SettingsCard title="Browser">
        <Program
          program={program}
          programPath={programPath}
          onProgramPath={onProgramPath}
        />
      </SettingsCard>
      <SettingsCard title="Sites">
        <SettingsRow
          title="Allowed sites"
          icon={ShieldCheck}
          description={
            <>
              Only these sites, and servers on your own computer (localhost),
              open in the browser tab. <Code size="inherit">example.com</Code>{" "}
              covers <Code size="inherit">www.example.com</Code> too;{" "}
              <Code size="inherit">*.example.com</Code> covers all subdomains.
            </>
          }
          detail={<Sites sites={sites} onSave={onSave} />}
        />
      </SettingsCard>
      <SettingsCard title="Data">
        <ClearData
          title="Clear browsing data"
          description="Deletes the cookies, storage and cache of every site opened in the browser tab."
          warning="You're signed out of the sites you opened in the browser tab. Your allowed sites stay."
          done="Browsing data cleared."
          onClear={() => onClearData("user")}
        />
        <ClearData
          title="Clear agents' browsing data"
          description="Deletes the cookies, storage and cache of every site agents opened in their own browser."
          warning="Agents are signed out of the sites you signed them in to. Your allowed sites stay."
          done="Agents' browsing data cleared."
          onClear={() => onClearData("agents")}
        />
      </SettingsCard>
    </VStack>
  );
}

function Program({
  program,
  programPath,
  onProgramPath,
}: Pick<BrowserSettingsProps, "program" | "programPath" | "onProgramPath">) {
  // Kept as typed until the field loses focus; then it's saved, so no browser
  // is looked for at half a path.
  const [draft, setDraft] = useState<string | null>(null);

  function save() {
    if (draft !== null && draft.trim() !== programPath) {
      onProgramPath(draft.trim());
    }
    setDraft(null);
  }

  return (
    <SettingsRow
      title="Browser program"
      icon={AppWindow}
      description="The browser tab runs its pages in a Chromium-family browser on this computer: Chrome, Chromium, Brave or Edge. It gets a profile of its own, apart from the one you use. Leave this empty to use the first one found, or enter a path."
      control={
        <TextInput
          label="Browser program"
          isLabelHidden
          size="sm"
          width={CONTROL_WIDTH}
          value={draft ?? programPath}
          placeholder="Found automatically"
          hasSpellCheck={false}
          autoComplete="off"
          onChange={setDraft}
          onEnter={save}
          onBlur={save}
        />
      }
      detail={
        <VStack role="status">
          {program !== undefined && (
            <Text type="supporting" color="secondary">
              {program !== null ? (
                <>
                  Using {program.name}:{" "}
                  <Code size="inherit">{program.path}</Code>
                </>
              ) : programPath !== "" ? (
                "There's no program at this path."
              ) : (
                "None was found on this computer."
              )}
            </Text>
          )}
        </VStack>
      }
    />
  );
}

function Sites({
  sites,
  onSave,
}: Pick<BrowserSettingsProps, "sites" | "onSave">) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function add() {
    const parsed = parseAllowedSite(draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const { site } = parsed;
    if (sites.includes(site)) {
      setError(`${site} is already on the list.`);
      return;
    }
    const refuse = (message: string) => {
      setDraft((typed) => typed || draft);
      setError(message);
    };
    setDraft("");
    setError(null);
    onSave([...sites, site]).then(
      (kept) => {
        // Rust has the last word on what a site is, and on two spellings of
        // the same one.
        if (kept.length <= sites.length) {
          refuse(`${site} isn't a site, or is already on the list.`);
        }
      },
      (e) => refuse(`Couldn't save the list: ${messageOf(e)}`),
    );
  }

  function remove(site: string) {
    // The list goes with its last row.
    if (sites.length === 1) inputRef.current?.focus();
    setError(null);
    onSave(sites.filter((s) => s !== site)).catch((e) =>
      setError(`Couldn't save the list: ${messageOf(e)}`),
    );
  }

  return (
    <VStack gap={3}>
      <HStack gap={2} align="start">
        <StackItem size="fill">
          <TextInput
            ref={inputRef}
            label="Add a site"
            isLabelHidden
            size="sm"
            width="100%"
            value={draft}
            placeholder="example.com"
            hasSpellCheck={false}
            autoComplete="off"
            status={error ? { type: "error", message: error } : undefined}
            onChange={(text) => {
              setDraft(text);
              setError(null);
            }}
            onEnter={add}
          />
        </StackItem>
        <Button variant="secondary" size="sm" label="Add" onClick={add} />
      </HStack>
      {sites.length === 0 ? (
        <Text type="supporting" color="secondary">
          None yet. Until you add one, only your own computer opens.
        </Text>
      ) : (
        <SiteList sites={sites} onRemove={remove} />
      )}
    </VStack>
  );
}

function SiteList({
  sites,
  onRemove,
}: {
  sites: string[];
  onRemove: (site: string) => void;
}) {
  const { listProps, getRowProps } = useRowList({
    ids: sites,
    selection: "none",
    onActivate: () => {
      // `useRowList` has put focus on the row by now.
      const row = document.activeElement;
      if (row instanceof HTMLElement) openRowMenu(row);
    },
    onNavigate: (event, site) => {
      if (event.key !== "Delete") return undefined;
      onRemove(site);
      return null;
    },
  });
  return (
    <VStack {...listProps} aria-label="Allowed sites">
      {sites.map((site, index) => (
        <RowFrame
          key={site}
          rowId={site}
          menuLabel="Site options"
          actions={[
            {
              id: "remove",
              label: "Remove",
              icon: Trash2,
              shortcut: "Delete",
              isInline: true,
              isDestructive: true,
              onSelect: () => onRemove(site),
            },
          ]}
        >
          {({ actions, revealProps }) => (
            <Item
              {...revealProps}
              {...getRowProps(site, {
                label: site,
                posInSet: index + 1,
                setSize: sites.length,
                hasMenu: true,
              })}
              density="compact"
              xstyle={rowFocusStyles.ring}
              startContent={<Globe size={13} />}
              label={site}
              endContent={actions}
            />
          )}
        </RowFrame>
      ))}
    </VStack>
  );
}

function ClearData({
  title,
  description,
  warning,
  done,
  onClear,
}: {
  title: string;
  description: string;
  /** Before it's done. */
  warning: string;
  /** Once it is. */
  done: string;
  onClear: () => Promise<void>;
}) {
  const [isAsking, setIsAsking] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);

  function clear() {
    setIsAsking(false);
    setIsClearing(true);
    setOutcome(null);
    onClear()
      .then(
        () => setOutcome(done),
        (e) => setOutcome(`Couldn't clear browsing data: ${messageOf(e)}`),
      )
      .then(() => setIsClearing(false));
  }

  return (
    <>
      <SettingsRow
        title={title}
        icon={Eraser}
        description={description}
        control={
          <Button
            variant="secondary"
            size="sm"
            label={title}
            isLoading={isClearing}
            onClick={() => setIsAsking(true)}
          >
            Clear
          </Button>
        }
        detail={
          <VStack role="status">
            {outcome !== null && (
              <Text type="supporting" color="secondary">
                {outcome}
              </Text>
            )}
          </VStack>
        }
      />
      <AlertDialog
        isOpen={isAsking}
        onOpenChange={setIsAsking}
        title={`${title}?`}
        description={warning}
        actionLabel="Clear"
        onAction={clear}
      />
    </>
  );
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
