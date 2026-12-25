import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowLeft,
  ArrowRight,
  Code,
  ExternalLink,
  RotateCw,
} from "lucide-react";
import { ProjectPageFrame } from "../primitives/ProjectPageFrame";
import { AddressBar } from "./AddressBar";
import { PanelErrorState } from "./PanelStates";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
  page: { flexGrow: 1, minHeight: 0 },
});

export interface HtmlFilePanelProps {
  title: string;
  /** The full path of the file shown. */
  path: string;
  /** The path from the project's folder, when the file is in it. */
  shownPath: string;
  /** Where the frame starts, null while there's nothing to show; a new
   * `loadKey` loads it again. */
  src: string | null;
  loadKey: string;
  error?: string;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  /** See `ProjectPageFrame`. */
  onPage: (url: string, path: string) => void;
  onLink: (url: string) => void;
  onFile: (path: string) => void;
  /** Loads the page shown again. */
  onReload: () => void;
  onViewSource: () => void;
  /** A web address was entered. */
  onGo: (url: string) => void;
  /** Another file's address was entered, as a `file:` URL. */
  onOpenFile: (fileUrl: string) => void;
  onOpenExternal: () => void;
}

// An `.html` file in a browser tab of its own: the same bar as a website's
// (`BrowserPanel`), around the page (see `ProjectPageFrame`).
export function HtmlFilePanel({
  title,
  path,
  shownPath,
  src,
  loadKey,
  error,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onPage,
  onLink,
  onFile,
  onReload,
  onViewSource,
  onGo,
  onOpenFile,
  onOpenExternal,
}: HtmlFilePanelProps) {
  return (
    <VStack xstyle={styles.host}>
      <AddressBar
        label="Browser"
        url={path}
        restingText={shownPath}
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
              onClick={onBack}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label="Forward"
              tooltip="Forward"
              isDisabled={!canGoForward}
              icon={<ArrowRight size={13} />}
              onClick={onForward}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label="Reload"
              tooltip="Reload"
              icon={<RotateCw size={13} />}
              onClick={onReload}
            />
          </>
        }
        endContent={
          <>
            <Button
              variant="ghost"
              size="sm"
              label="View source"
              icon={<Code size={13} />}
              onClick={onViewSource}
            />
            <IconButton
              variant="ghost"
              size="sm"
              label="Open in system browser"
              tooltip="Open in system browser"
              icon={<ExternalLink size={13} />}
              onClick={onOpenExternal}
            />
          </>
        }
      />
      {error !== undefined ? (
        <PanelErrorState
          title="Couldn't open this file"
          error={error}
          onRetry={onReload}
        />
      ) : (
        src !== null && (
          <VStack xstyle={styles.page}>
            <ProjectPageFrame
              key={loadKey}
              src={src}
              title={title}
              onPage={onPage}
              onLink={onLink}
              onFile={onFile}
            />
          </VStack>
        )
      )}
    </VStack>
  );
}
