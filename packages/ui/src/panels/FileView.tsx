import type { Preferences } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  radiusVars,
  shadowVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Code, ExternalLink, Eye, FileQuestion } from "lucide-react";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import ImageView from "../primitives/ImageView";
import Markdown from "../primitives/Markdown";
import { LinkBaseContext } from "../primitives/markdownContexts";
import PdfView from "../primitives/PdfView";
import { transcriptWidthStyles } from "../thread/transcriptWidth.stylex";
import { PanelEmptyState, PanelErrorState } from "./PanelStates";

const styles = stylex.create({
  host: {
    position: "relative",
    height: "100%",
    minHeight: 0,
    overflow: "hidden",
  },
  // Floats over the content's top-right corner, clear of its scrollbar,
  // rather than taking a toolbar row: the Preview/Source switch, or a media
  // file's Open in default app. The switch's track is translucent, so it
  // gets a solid backing to stay legible over text.
  corner: {
    position: "absolute",
    top: spacingVars["--spacing-2"],
    right: spacingVars["--spacing-4"],
    zIndex: 1,
    backgroundColor: colorVars["--color-background-popover"],
    borderRadius: radiusVars["--radius-element"],
    boxShadow: shadowVars["--shadow-low"],
  },
  pane: { flexGrow: 1, flexBasis: 0, minHeight: 0, overflow: "hidden" },
  // Kept mounted while the Preview shows, so its cursor, undo history and
  // comment threads survive the switch.
  hidden: { display: "none" },
  // A plain scrolling box, not `ScrollableArea`, which ignores a `scrollTop`
  // written before it has measured. Full width, so its scrollbar is at the
  // pane's edge; the text's width is the column's inside it.
  preview: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    overflowY: "auto",
  },
  // The document, centred and as wide as the thread's transcript
  // (`transcriptWidthStyles`). Its side margins are what a reply's text has
  // inside the transcript's column, the message list's and the bubble's
  // --spacing-4 each, so the two texts are equally wide.
  document: {
    width: "100%",
    // Without this it would shrink to the scrolling box's height.
    flexShrink: 0,
    marginInline: "auto",
    paddingBlock: spacingVars["--spacing-6"],
    paddingInline: spacingVars["--spacing-8"],
    // The app's chrome is unselectable; a document is something you copy
    // from.
    userSelect: "text",
  },
});

export type FileMedia =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  // `url` shows the same bytes (an object URL).
  | { status: "ready"; kind: "image" | "pdf"; bytes: Uint8Array; url: string };

export interface MediaFileViewProps {
  name: string;
  media: FileMedia;
  onRetry: () => void;
  onOpenExternally: () => void;
}

// An image or PDF file's tab, in `ImageView` or `PdfView`.
export function MediaFileView({
  name,
  media,
  onRetry,
  onOpenExternally,
}: MediaFileViewProps) {
  let body: ReactNode;
  if (media.status === "loading") {
    body = (
      <VStack padding={4} hAlign="center">
        <Skeleton width={280} height={200} />
      </VStack>
    );
  } else if (media.status === "error") {
    body = (
      <PanelErrorState
        title={`Couldn't open ${name}`}
        error={media.error}
        onRetry={onRetry}
      />
    );
  } else if (media.kind === "pdf") {
    body = <PdfView data={media.bytes} name={name} />;
  } else {
    body = (
      <ImageView src={media.url} alt={name} byteSize={media.bytes.length} />
    );
  }

  return (
    <VStack xstyle={styles.host}>
      {body}
      <VStack xstyle={styles.corner}>
        <Button
          label="Open in default app"
          tooltip="Open in default app"
          variant="ghost"
          size="sm"
          isIconOnly
          icon={<Icon icon={ExternalLink} size="sm" />}
          onClick={onOpenExternally}
        />
      </VStack>
    </VStack>
  );
}

// A file that's neither text nor an image or PDF: say so calmly instead of
// showing its bytes as garbage text.
export function BinaryFileView({
  onOpenExternally,
}: {
  onOpenExternally: () => void;
}) {
  return (
    <PanelEmptyState
      icon={FileQuestion}
      title="Binary file"
      description="This file isn't text, so it can't be shown here."
      action={
        <Button
          label="Open in default app"
          size="sm"
          icon={<Icon icon={ExternalLink} size="sm" />}
          onClick={onOpenExternally}
        />
      }
    />
  );
}

// An SVG's Preview: the source as an image, so it follows edits as typed.
function svgDataUrl(source: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
}

export type FileViewMode = "preview" | "source";

export interface FileEditorFrameProps {
  name: string;
  content: string;
  // What Preview shows; null for a file that only has its source.
  preview: "markdown" | "svg" | null;
  mode: FileViewMode;
  onModeChange: (mode: FileViewMode) => void;
  // Opens the saved file's preview in a tab of its own (an HTML file), from a
  // Preview button in the corner. Omitted for a file without one.
  onOpenPreview?: () => void;
  // The folder a Markdown preview's relative links resolve against.
  linkBase: string;
  // The user's transcript width, which a Markdown preview's text follows.
  width?: Preferences["transcriptWidth"];
  // Gone from disk, with unsaved edits here.
  isDeleted: boolean;
  // Another one on disk than the unsaved edits were made in, so it wasn't
  // saved: it's either this one or that one.
  hasChanged: boolean;
  // Ctrl/⌘+S inside this file.
  onSave: () => void;
  // Saves it over the one on disk.
  onOverwrite: () => void;
  // Shows the one on disk instead.
  onDiscard: () => void;
  // The box the app mounts its editor in; it stays mounted under Preview.
  editorRef: Ref<HTMLDivElement>;
  // The Markdown preview's scrolling box.
  previewRef: Ref<HTMLDivElement>;
  // What the app portals into its editor (comment threads).
  children?: ReactNode;
}

// A text file's tab, around the app's code editor: Markdown gets a rendered
// Preview beside its Source, an SVG an image Preview, and an HTML file a
// button that opens its preview tab.
export function FileEditorFrame({
  name,
  content,
  preview,
  mode,
  onModeChange,
  onOpenPreview,
  linkBase,
  width = "md",
  isDeleted,
  hasChanged,
  onSave,
  onOverwrite,
  onDiscard,
  editorRef,
  previewRef,
  children,
}: FileEditorFrameProps) {
  const isPreviewShown = mode === "preview" && preview !== null;
  return (
    <VStack
      xstyle={styles.host}
      // Here rather than on the window, so with a file tab open in each area
      // Ctrl+S saves the one being typed in.
      onKeyDown={(e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          onSave();
        }
      }}
    >
      {isDeleted && (
        <Banner
          status="warning"
          container="section"
          title="Deleted from disk"
          description="This file is gone, but has unsaved edits here. Saving writes it back."
        />
      )}
      {hasChanged && !isDeleted && (
        <Banner
          status="warning"
          container="section"
          title="Changed on disk"
          description="Something else wrote this file since you opened it, so your edits aren't saved."
          endContent={
            <HStack gap={2}>
              <Button
                label="Discard my edits"
                variant="ghost"
                size="sm"
                onClick={onDiscard}
              />
              <Button
                label="Overwrite"
                variant="secondary"
                size="sm"
                onClick={onOverwrite}
              />
            </HStack>
          }
        />
      )}
      <VStack
        ref={editorRef}
        xstyle={[styles.pane, isPreviewShown && styles.hidden]}
      >
        {children}
      </VStack>
      {isPreviewShown && preview === "svg" && (
        <ImageView
          src={svgDataUrl(content)}
          alt={name}
          byteSize={new TextEncoder().encode(content).length}
        />
      )}
      {isPreviewShown && preview === "markdown" && (
        <VStack
          ref={previewRef}
          role="group"
          aria-label="Preview"
          tabIndex={0}
          xstyle={styles.preview}
        >
          <VStack xstyle={[styles.document, transcriptWidthStyles[width]]}>
            <LinkBaseContext.Provider value={linkBase}>
              <Markdown content={content} isDocument />
            </LinkBaseContext.Provider>
          </VStack>
        </VStack>
      )}
      {onOpenPreview && (
        <VStack xstyle={styles.corner}>
          <Button
            label="Preview"
            tooltip="Preview the saved file"
            variant="ghost"
            size="sm"
            icon={<Icon icon={Eye} size="sm" />}
            onClick={onOpenPreview}
          />
        </VStack>
      )}
      {preview !== null && (
        <VStack xstyle={styles.corner}>
          <SegmentedControl
            label="Show"
            size="sm"
            value={mode}
            onChange={(next) => {
              if (next === "preview" || next === "source") onModeChange(next);
            }}
          >
            <SegmentedControlItem
              value="preview"
              label="Preview"
              icon={<Eye size={13} />}
            />
            <SegmentedControlItem
              value="source"
              label="Source"
              icon={<Code size={13} />}
            />
          </SegmentedControl>
        </VStack>
      )}
    </VStack>
  );
}
