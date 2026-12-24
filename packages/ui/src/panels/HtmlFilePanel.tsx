import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import { Code, ExternalLink, RotateCw } from "lucide-react";
import { HtmlPreviewFrame } from "../primitives/HtmlPreview";
import { AddressBar } from "./AddressBar";
import { PanelErrorState } from "./PanelStates";

const styles = stylex.create({
  host: { height: "100%", minHeight: 0 },
  page: { flexGrow: 1, minHeight: 0 },
});

export interface HtmlFilePanelProps {
  title: string;
  /** The file's full path. */
  path: string;
  /** The path from the project's folder, when the file is in it. */
  shownPath: string;
  /** Null while it loads, or when it couldn't be read. */
  html: string | null;
  error?: string;
  /** Reads the file again. */
  onReload: () => void;
  onViewSource: () => void;
  /** A web address was entered. */
  onGo: (url: string) => void;
  /** Another file's address was entered, as a `file:` URL. */
  onOpenFile: (fileUrl: string) => void;
  onOpenExternal: () => void;
}

// An `.html` file in a browser tab of its own: the same bar as a website's
// (`BrowserPanel`), around the sandboxed page every HTML preview runs in (see
// `HtmlPreview.tsx`).
export function HtmlFilePanel({
  title,
  path,
  shownPath,
  html,
  error,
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
          <IconButton
            variant="ghost"
            size="sm"
            label="Reload"
            tooltip="Reload"
            icon={<RotateCw size={13} />}
            onClick={onReload}
          />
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
        html !== null && (
          <VStack xstyle={styles.page}>
            <HtmlPreviewFrame html={html} isFill title={title} />
          </VStack>
        )
      )}
    </VStack>
  );
}
