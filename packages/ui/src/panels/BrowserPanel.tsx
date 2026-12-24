import type {
  BrowserBlocked,
  BrowserHistoryAction,
} from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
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
import type { KeyboardEvent, ReactNode, Ref } from "react";
import { rowFocusStyles } from "../primitives/rowActions";
import { AddressBar } from "./AddressBar";
import { PanelEmptyState, PanelErrorState } from "./PanelStates";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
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
  /** The address entered is a file on this computer, as a `file:` URL. */
  onOpenFile: (fileUrl: string) => void;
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
  onOpenFile,
  onHistory,
  onOpenExternal,
}: PanelProps) {
  return (
    <AddressBar
      label="Browser"
      url={url}
      onGo={onGo}
      onOpenFile={onOpenFile}
      startContent={
        <>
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
        </>
      }
      endContent={
        <IconButton
          variant="ghost"
          size="sm"
          label="Open in system browser"
          tooltip="Open in system browser"
          isDisabled={url === ""}
          icon={<ExternalLink size={13} />}
          onClick={onOpenExternal}
        />
      }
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
