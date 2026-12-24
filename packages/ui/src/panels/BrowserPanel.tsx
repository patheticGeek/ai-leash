import { displayWebAddress, parseWebAddress } from "@ai-leash/core/text";
import type {
  BrowserBlocked,
  BrowserHistoryAction,
} from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowLeft,
  ArrowRight,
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
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { rowFocusStyles } from "../primitives/rowActions";
import { PanelEmptyState, PanelErrorState } from "./PanelStates";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
  toolbar: { width: "100%" },
  address: { minWidth: 0 },
  body: { position: "relative", flexGrow: 1, minHeight: 0 },
  scroll: { height: "100%", overflowY: "auto" },
  page: { height: "100%" },
  // Exactly where the page was: it fills the box the page is laid over.
  snapshot: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    objectPosition: "left top",
  },
});

export interface BrowserPanelProps {
  /** The page shown, or where the user last tried to go; "" on a new tab. */
  url: string;
  /** Nothing has been opened in this tab yet. */
  isNew: boolean;
  title: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Why the page couldn't load. */
  error: string | null;
  blocked: BrowserBlocked | null;
  /** A picture of the page, while the page itself is hidden under a menu or
   * dialog (the page is drawn over everything the app draws). */
  snapshot: string | null;
  /** The box the app lays the page over, there whatever it holds. */
  pageRef: Ref<HTMLDivElement>;
  /** The tab stop that stands for the page. The app focuses it while the page
   * has the keyboard, so that's where focus is when the page is hidden. */
  standInRef: Ref<HTMLDivElement>;
  /** Tab reached the page. */
  onFocusPage: () => void;
  onGo: (url: string) => void;
  onHistory: (action: BrowserHistoryAction) => void;
  onRetry: () => void;
  onOpenExternal: () => void;
  onAllowOnce: () => void;
  onAlwaysAllow: () => void;
  onDismissBlocked: () => void;
  onOpenSettings: () => void;
}

type PanelProps = Omit<BrowserPanelProps, "pageRef" | "standInRef">;

// A web page in a tab. The page itself is the app's: a native view laid over
// `pageRef`'s box, above everything HTML draws.
export function BrowserPanel({
  pageRef,
  standInRef,
  ...props
}: BrowserPanelProps) {
  const { blocked, error, isNew, title } = props;
  return (
    <VStack xstyle={styles.host}>
      <BrowserToolbar {...props} />
      {/* Always there, so a bar that comes in is read out. */}
      <VStack role="status">
        {blocked?.isInPage && (
          <BlockedBar key={blocked.url} {...props} blocked={blocked} />
        )}
      </VStack>
      <VStack ref={pageRef} xstyle={styles.body}>
        {blocked && !blocked.isInPage ? (
          <Message>
            <BlockedPage {...props} blocked={blocked} />
          </Message>
        ) : error !== null ? (
          <Message>
            <PanelErrorState
              title="Couldn't open this page"
              error={error}
              onRetry={props.onRetry}
            />
          </Message>
        ) : isNew ? (
          <PanelEmptyState
            icon={Globe}
            title="Open a page"
            description="Enter an address above, like localhost:3000 for your dev server. Other sites open once you allow them."
          />
        ) : (
          // A tab stop that hands focus to the page over it.
          <VStack
            ref={standInRef}
            role="group"
            aria-label={title ? `Page: ${title}` : "Page"}
            tabIndex={0}
            onFocus={props.onFocusPage}
            onKeyDown={keepTyping}
            xstyle={[styles.page, rowFocusStyles.ring]}
          >
            {props.snapshot !== null && (
              <img
                src={props.snapshot}
                alt=""
                draggable={false}
                {...stylex.props(styles.snapshot)}
              />
            )}
          </VStack>
        )}
      </VStack>
    </VStack>
  );
}

// Typed for the page while it's hidden under something: lost, but not taken
// for one of the app's plain-key shortcuts (`/`).
function keepTyping(e: KeyboardEvent) {
  const isTyping = e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey;
  if (isTyping) e.stopPropagation();
}

/** The tab on a system the native page isn't built for. */
export function BrowserUnavailable() {
  return (
    <PanelEmptyState
      icon={Globe}
      title="The browser tab isn't available here"
      description="It's only available on Linux for now."
    />
  );
}

// What took the page's place. `EmptyState` reads itself out as it appears.
function Message({ children }: { children: ReactNode }) {
  return <VStack xstyle={styles.scroll}>{children}</VStack>;
}

function BrowserToolbar({
  url,
  isNew,
  isLoading,
  canGoBack,
  canGoForward,
  onGo,
  onHistory,
  onOpenExternal,
}: PanelProps) {
  // An address that isn't one: said in a row of its own, since the page would
  // cover a message floating under the field.
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Toolbar
        label="Browser"
        size="sm"
        dividers={["bottom"]}
        // Without the toolbar's "← → to navigate" hint, which would drop onto
        // the page: in the address the arrows move the caret.
        onFocus={(e) => {
          if (e.target instanceof HTMLInputElement) e.preventDefault();
        }}
        startContent={
          <HStack gap={0.5} vAlign="center" xstyle={styles.toolbar}>
            <IconButton
              variant="ghost"
              size="sm"
              label="Back"
              tooltip="Back"
              isDisabled={!canGoBack}
              icon={<ArrowLeft size={13} />}
              onClick={() => onHistory("back")}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label="Forward"
              tooltip="Forward"
              isDisabled={!canGoForward}
              icon={<ArrowRight size={13} />}
              onClick={() => onHistory("forward")}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label={isLoading ? "Stop" : "Reload"}
              tooltip={isLoading ? "Stop" : "Reload"}
              isDisabled={isNew}
              icon={isLoading ? <X size={13} /> : <RotateCw size={13} />}
              onClick={() => onHistory(isLoading ? "stop" : "reload")}
            />
            <StackItem size="fill" xstyle={styles.address}>
              <AddressField
                url={url}
                problem={problem}
                onProblem={setProblem}
                onGo={onGo}
              />
            </StackItem>
            <IconButton
              variant="ghost"
              size="sm"
              label="Open in system browser"
              tooltip="Open in system browser"
              isDisabled={url === ""}
              icon={<ExternalLink size={13} />}
              onClick={onOpenExternal}
            />
          </HStack>
        }
      />
      {problem !== null && (
        <Banner
          role="alert"
          container="section"
          status="error"
          title={problem}
        />
      )}
    </>
  );
}

// The address. At rest it reads from the site's real name on (see
// `displayWebAddress`); with focus it's the whole URL, selected.
function AddressField({
  url,
  problem,
  onProblem,
  onGo,
}: {
  url: string;
  problem: string | null;
  onProblem: (problem: string | null) => void;
  onGo: (url: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Focus came from the press under way, whose release would drop the
  // selection again.
  const isFocusingPress = useRef(false);
  const isEditing = draft !== null;

  // Each time the tab shows with nothing in it, not only the first.
  const isEmpty = url === "";
  useEffect(() => {
    if (isEmpty) inputRef.current?.focus();
  }, [isEmpty]);

  // Once the field holds the whole URL. Not on the first letter typed: a
  // window without focus sends no focus event, and that letter would be
  // selected and typed over.
  const isJustFocused = useRef(false);
  useLayoutEffect(() => {
    if (isEditing && isJustFocused.current) inputRef.current?.select();
    isJustFocused.current = false;
  }, [isEditing]);

  function go() {
    const parsed = parseWebAddress(draft ?? url);
    if (!parsed.ok) {
      onProblem(parsed.error);
      return;
    }
    onProblem(null);
    setDraft(parsed.url);
    onGo(parsed.url);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    if (draft === url && problem === null) return;
    e.preventDefault();
    e.stopPropagation();
    onProblem(null);
    setDraft(url);
  }

  return (
    <TextInput
      ref={inputRef}
      label="Address"
      isLabelHidden
      size="sm"
      width="100%"
      placeholder="Enter an address"
      value={draft ?? displayWebAddress(url)}
      autoComplete="off"
      hasSpellCheck={false}
      status={
        problem === null ? undefined : { type: "error", message: problem }
      }
      // The message is in the row under the toolbar; this marks the field.
      statusVariant="tooltip"
      onChange={(text) => {
        setDraft(text);
        onProblem(null);
      }}
      onEnter={go}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (isEditing) return;
        isJustFocused.current = true;
        setDraft(url);
      }}
      onBlur={() => {
        // What was typed on a new tab has no address to give way to.
        if (isEmpty) return;
        setDraft(null);
        onProblem(null);
      }}
      onMouseDown={() => {
        isFocusingPress.current = document.activeElement !== inputRef.current;
      }}
      onMouseUp={() => {
        const input = inputRef.current;
        const hasSelection = input?.selectionStart !== input?.selectionEnd;
        if (isFocusingPress.current && !hasSelection) input?.select();
        isFocusingPress.current = false;
      }}
    />
  );
}

type BlockedProps = Omit<PanelProps, "blocked"> & {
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
          <Button
            variant="ghost"
            size="sm"
            label="Browser settings"
            icon={<Settings size={13} />}
            onClick={onOpenSettings}
          />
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
