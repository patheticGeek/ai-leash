import { webAddressHost } from "@ai-leash/core/text";
import type {
  BrowserBlocked,
  BrowserDevice,
  BrowserDialog,
  BrowserHistoryAction,
  BrowserPageSize,
} from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Code,
  ExternalLink,
  Globe,
  RotateCw,
  Settings,
  ShieldBan,
  X,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { AddressBar } from "./AddressBar";
import { AgentLine, type AgentLineProps } from "./AgentLine";
import { PageSizeMenu } from "./PageSizeMenu";
import { PageView, type PageViewProps } from "./PageView";
import { PanelEmptyState, PanelErrorState } from "./PanelStates";
import { type Box, zoomIn } from "./pageSize";
import { useBoxSize } from "./useBoxSize";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
  body: { flexGrow: 1, minHeight: 0 },
  scroll: { height: "100%", overflowY: "auto" },
});

export interface BrowserFile {
  /** The path from the project's folder, when the file is in it. */
  shownPath: string;
  onViewSource: () => void;
}

export interface BrowserPanelProps {
  /** The page shown, or where the user last tried to go; "" on a new tab. */
  url: string;
  /** The page is an HTML file's; `url` is its full path. */
  file?: BrowserFile;
  /** Nothing has been opened in this tab yet. */
  isNew: boolean;
  title: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Why the page couldn't load. */
  error: string | null;
  blocked: BrowserBlocked | null;
  /** What the page asks; it does nothing until it's answered. */
  dialog: BrowserDialog | null;
  /** The page itself. */
  view: PageViewProps;
  /** The size the user gave the page; null: the tab's. */
  pageSize: BrowserPageSize | null;
  /** The devices it can be shown as on. */
  devices: BrowserDevice[];
  onPageSize: (size: BrowserPageSize | null) => void;
  /** An agent uses the tab: the user watches, and can take over. */
  agent?: AgentLineProps;
  onGo: (url: string) => void;
  /** The address entered is a file on this computer, as a `file:` URL. */
  onOpenFile: (fileUrl: string) => void;
  onHistory: (action: BrowserHistoryAction) => void;
  onRetry: () => void;
  onOpenExternal: () => void;
  onAllowOnce: () => void;
  onAlwaysAllow: () => void;
  onDismissBlocked: () => void;
  /** `text` is what was entered for a `prompt`. */
  onAnswerDialog: (isAccepted: boolean, text: string | null) => void;
  onOpenSettings: () => void;
}

// A web page in a tab, under a toolbar with its address.
export function BrowserPanel(props: BrowserPanelProps) {
  const { error, isNew, title, view, pageSize, agent } = props;
  // The agent has the page: what it asks for is the agent's to answer.
  const isWatched = agent !== undefined && agent.control !== "user";
  const blocked = isWatched ? null : props.blocked;
  const dialog = isWatched ? null : props.dialog;
  const [isNudged, nudge] = useNudge();
  const bodyRef = useRef<HTMLDivElement>(null);
  const box = useBoxSize(bodyRef);
  const zoom = zoomIn(pageSize, box);
  return (
    <VStack xstyle={styles.host}>
      <BrowserToolbar {...props} box={box} zoom={zoom} isWatched={isWatched} />
      {agent && <AgentLine {...agent} isNudged={isNudged && isWatched} />}
      {/* Always there, so a bar that comes in is read out. */}
      <VStack role="status">
        {blocked?.isInPage && (
          <BlockedBar key={blocked.url} {...props} blocked={blocked} />
        )}
        {dialog && (
          <DialogBar
            key={`${dialog.kind} ${dialog.message}`}
            {...props}
            dialog={dialog}
          />
        )}
      </VStack>
      <VStack ref={bodyRef} xstyle={styles.body}>
        {blocked && !blocked.isInPage ? (
          <Message>
            <BlockedPage {...props} blocked={blocked} />
          </Message>
        ) : error !== null ? (
          <Message>
            <PanelErrorState
              title={
                props.file
                  ? "Couldn't open this file"
                  : "Couldn't open this page"
              }
              error={error}
              onRetry={isWatched ? undefined : props.onRetry}
            />
          </Message>
        ) : isNew && isWatched ? (
          <PanelEmptyState
            icon={Bot}
            title="No page is open"
            description="The next page the agent opens shows here."
          />
        ) : isNew ? (
          <PanelEmptyState
            icon={Globe}
            title="Open a page"
            description="Enter an address above, like localhost:3000 for your dev server. Other sites open once you allow them."
          />
        ) : (
          <PageView
            label={title ? `Page: ${title}` : "Page"}
            size={pageSize}
            zoom={zoom}
            onRefused={isWatched ? nudge : undefined}
            lastAction={agent?.lastAction}
            {...view}
          />
        )}
      </VStack>
    </VStack>
  );
}

// How long the user is pointed at Take over.
const NUDGE_MS = 1600;

function useNudge(): [boolean, () => void] {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (count === 0) return;
    const timer = setTimeout(() => setCount(0), NUDGE_MS);
    return () => clearTimeout(timer);
  }, [count]);
  return [count > 0, () => setCount((n) => n + 1)];
}

interface BrowserUnavailableProps {
  onOpenSettings: () => void;
  /** An HTML file's tab: what can still be done with the file. */
  file?: Pick<BrowserFile, "onViewSource"> & { onOpenExternal: () => void };
}

/** The tab on a computer with no browser to run the page in. */
export function BrowserUnavailable({
  onOpenSettings,
  file,
}: BrowserUnavailableProps) {
  return (
    <PanelEmptyState
      icon={Globe}
      title="No browser to open pages with"
      description="This tab uses Chrome, Chromium, Brave or Edge, and none was found on this computer. If you have one, set its path in the settings."
      action={
        <HStack gap={2} wrap="wrap" hAlign="center">
          {file && (
            <>
              <Button
                variant="secondary"
                size="sm"
                label="View source"
                onClick={file.onViewSource}
              />
              <Button
                variant="secondary"
                size="sm"
                label="Open in system browser"
                onClick={file.onOpenExternal}
              />
            </>
          )}
          <SettingsButton onOpenSettings={onOpenSettings} />
        </HStack>
      }
    />
  );
}

function SettingsButton({
  onOpenSettings,
}: Pick<BrowserPanelProps, "onOpenSettings">) {
  return (
    <Button
      variant="ghost"
      size="sm"
      label="Browser settings"
      icon={<Settings size={13} />}
      onClick={onOpenSettings}
    />
  );
}

// What took the page's place. `EmptyState` reads itself out as it appears.
function Message({ children }: { children: ReactNode }) {
  return <VStack xstyle={styles.scroll}>{children}</VStack>;
}

function BrowserToolbar({
  url,
  file,
  isNew,
  isLoading,
  canGoBack,
  canGoForward,
  onGo,
  onOpenFile,
  onHistory,
  onOpenExternal,
  pageSize,
  devices,
  onPageSize,
  box,
  zoom,
  isWatched,
}: BrowserPanelProps & {
  box: Box | null;
  zoom: number;
  isWatched: boolean;
}) {
  return (
    <AddressBar
      label="Browser"
      url={url}
      restingText={file?.shownPath}
      isReadOnly={isWatched}
      onGo={onGo}
      onOpenFile={onOpenFile}
      startContent={
        <>
          <IconButton
            variant="ghost"
            size="sm"
            label="Back"
            tooltip="Back"
            isDisabled={isWatched || !canGoBack}
            icon={<ArrowLeft size={13} />}
            onClick={() => onHistory("back")}
          />
          <IconButton
            variant="ghost"
            size="sm"
            label="Forward"
            tooltip="Forward"
            isDisabled={isWatched || !canGoForward}
            icon={<ArrowRight size={13} />}
            onClick={() => onHistory("forward")}
          />
          <IconButton
            variant="ghost"
            size="sm"
            label={isLoading ? "Stop" : "Reload"}
            tooltip={isLoading ? "Stop" : "Reload"}
            isDisabled={isWatched || isNew}
            icon={isLoading ? <X size={13} /> : <RotateCw size={13} />}
            onClick={() => onHistory(isLoading ? "stop" : "reload")}
          />
        </>
      }
      endContent={
        <>
          <PageSizeMenu
            size={pageSize}
            devices={devices}
            box={box}
            zoom={zoom}
            onSize={onPageSize}
            isZoomOnly={isWatched}
          />
          {file && (
            <IconButton
              variant="ghost"
              size="sm"
              label="View source"
              tooltip="View source"
              icon={<Code size={13} />}
              onClick={file.onViewSource}
            />
          )}
          <IconButton
            variant="ghost"
            size="sm"
            label="Open in system browser"
            tooltip="Open in system browser"
            isDisabled={url === ""}
            icon={<ExternalLink size={13} />}
            onClick={onOpenExternal}
          />
        </>
      }
    />
  );
}

type BlockedProps = Omit<BrowserPanelProps, "blocked"> & {
  blocked: BrowserBlocked;
};

const ALLOW_ONCE_HINT = "Allowing it once lasts until you close this tab.";

// Letters of other alphabets come as punycode, so a look-alike shows.
const punycodeHint = (host: string) =>
  /(^|\.)xn--/.test(host)
    ? " A name with “xn--” has letters from other alphabets, which can pass for another site."
    : "";

// The address the user went to isn't allowed: takes the page's place.
function BlockedPage({
  blocked,
  onAllowOnce,
  onAlwaysAllow,
  onOpenSettings,
}: BlockedProps) {
  const { host } = blocked;
  if (host === "") {
    return (
      <PanelEmptyState
        icon={ShieldBan}
        title="This address can't open here"
        description="The browser tab opens http and https pages, and never AI Leash's own."
      />
    );
  }
  return (
    <PanelEmptyState
      icon={ShieldBan}
      title={`${host} isn't on your allow list`}
      description={`Only sites you allow open in the browser tab. Allow this one if you know and trust it. ${ALLOW_ONCE_HINT}${punycodeHint(host)}`}
      action={
        <HStack gap={2} wrap="wrap" hAlign="center">
          <Button
            variant="secondary"
            size="sm"
            label="Allow once"
            onClick={onAllowOnce}
          />
          <Button
            variant="secondary"
            size="sm"
            label="Always allow"
            onClick={onAlwaysAllow}
          />
          <SettingsButton onOpenSettings={onOpenSettings} />
        </HStack>
      }
    />
  );
}

// Something the open page tried to open isn't allowed: the page stays.
function BlockedBar({
  blocked,
  onAllowOnce,
  onAlwaysAllow,
  onDismissBlocked,
}: BlockedProps) {
  const { host } = blocked;
  return (
    <Banner
      container="section"
      status="warning"
      title={
        host === ""
          ? "Blocked an address that can't open here"
          : `Blocked ${host}`
      }
      isDismissable
      dismissLabel="Dismiss"
      onDismiss={onDismissBlocked}
      endContent={
        host !== "" && (
          <>
            <Button
              variant="ghost"
              size="sm"
              label="Allow once"
              onClick={onAllowOnce}
            />
            <Button
              variant="ghost"
              size="sm"
              label="Always allow"
              onClick={onAlwaysAllow}
            />
          </>
        )
      }
    />
  );
}

const DIALOG_BUTTONS = {
  alert: { accept: "OK", refuse: null },
  confirm: { accept: "OK", refuse: "Cancel" },
  prompt: { accept: "OK", refuse: "Cancel" },
  beforeunload: { accept: "Leave", refuse: "Stay" },
} as const;

// What the page asks. A bar in its tab, since a real dialog would hold up the
// whole app for a page's sake. It takes the keyboard from the page, which can't
// use it until there's an answer, and gives it back.
function DialogBar({
  url,
  dialog: { kind, message, defaultText },
  view: { fieldRef },
  onAnswerDialog,
}: Omit<BrowserPanelProps, "dialog"> & { dialog: BrowserDialog }) {
  const [text, setText] = useState(defaultText);
  const inputRef = useRef<HTMLInputElement>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const page = fieldRef.current;
    if (!page || document.activeElement !== page) return;
    (inputRef.current ?? acceptRef.current)?.focus();
    return () => page.focus({ preventScroll: true });
  }, [fieldRef]);

  const buttons = DIALOG_BUTTONS[kind];
  const isPrompt = kind === "prompt";
  const accept = () => onAnswerDialog(true, isPrompt ? text : null);
  const refuse = () => onAnswerDialog(false, null);
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    refuse();
  }

  return (
    <VStack onKeyDown={onKeyDown}>
      <Banner
        container="section"
        status="info"
        title={
          kind === "beforeunload"
            ? "Leave this page?"
            : `${webAddressHost(url) || "This page"} says`
        }
        description={
          kind === "beforeunload" ? "What you entered may be lost." : message
        }
        endContent={
          <>
            {buttons.refuse !== null && (
              <Button
                variant="ghost"
                size="sm"
                label={buttons.refuse}
                onClick={refuse}
              />
            )}
            <Button
              ref={acceptRef}
              variant="secondary"
              size="sm"
              label={buttons.accept}
              onClick={accept}
            />
          </>
        }
        collapsible={false}
      >
        {isPrompt && (
          <TextInput
            ref={inputRef}
            label="Answer"
            isLabelHidden
            size="sm"
            width="100%"
            value={text}
            autoComplete="off"
            onChange={setText}
            onEnter={accept}
          />
        )}
      </Banner>
    </VStack>
  );
}
