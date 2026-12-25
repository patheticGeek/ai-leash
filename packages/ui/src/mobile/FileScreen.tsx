import type { FileText, HostComment } from "@ai-leash/core/host";
import { formatBytes } from "@ai-leash/core/text";
import { folderOf } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import {
  AtSign,
  ChevronLeft,
  ChevronRight,
  CircleArrowUp,
  FileDiff,
  FileQuestion,
  Lock,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { type DiffReview, FileLines } from "../panels/DiffLines";
import type { FileViewMode } from "../panels/FileView";
import { PanelEmptyState, PanelErrorState } from "../panels/PanelStates";
import type { TouchReview } from "../panels/touchReview";
import ImageView from "../primitives/ImageView";
import Markdown from "../primitives/Markdown";
import { LinkBaseContext } from "../primitives/markdownContexts";
import PdfView from "../primitives/PdfView";
import { TouchPromptsContext } from "../thread/promptContext";
import { anchorOf } from "./anchorOf";
import { CommentSheets } from "./CommentSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import { type CommentSheet, useCommenting } from "./commentSheets";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import type { OnSheetChange } from "./PhoneSheet";

const styles = stylex.create({
  // The page has it off; what's in a file can be copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
  // It scrolls, and zooms, by itself.
  media: { height: "100%" },
});

export type FileContent =
  // Of an image or a PDF, how much is here, from 0 to 1, and of how many bytes.
  | { status: "loading"; progress?: { done: number; size: number } }
  | { status: "error"; error: string }
  // This phone may know of it, not open it.
  | { status: "locked"; why: string }
  | { status: "text"; text: FileText }
  // `url` shows the same bytes (an object URL).
  | { status: "image"; bytes: Uint8Array; url: string }
  | { status: "pdf"; bytes: Uint8Array; url: string };

export interface FileScreenProps
  extends Pick<DiffReview, "onAdd" | "onEdit" | "onDelete"> {
  connection: MobileConnection;
  path: string;
  // What git says of it: "modified".
  change?: string;
  // Why this computer has nothing to show here at all.
  cannotOpen?: string;
  content: FileContent;
  onReload: () => void;
  // Null for a file that only has its source.
  mode: FileViewMode | null;
  onModeChange: (mode: FileViewMode) => void;
  // Another page of a long one's lines.
  onPageChange: (page: number) => void;
  // The lines it was opened for.
  marked?: { startLine: number; endLine: number };
  // The whole checkout's.
  comments: readonly HostComment[];
  // They can be read, not written.
  isReadOnly: boolean;
  // Something that wasn't done.
  problem: string | null;
  onDismissProblem: () => void;
  sheet: CommentSheet | null;
  onSheetChange: OnSheetChange<CommentSheet>;
  // Left out for one that didn't change.
  onShowDiff?: () => void;
  // Left out where no message can be written.
  onMention?: () => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// One of a checkout's files on the phone, to read. A line's number takes a
// comment, as in its diff.
export function FileScreen({
  connection,
  path,
  change,
  cannotOpen,
  content,
  onReload,
  mode,
  onModeChange,
  onPageChange,
  problem,
  onDismissProblem,
  sheet,
  onSheetChange,
  onShowDiff,
  onMention,
  onBack,
  onRetry,
  onConnect,
  ...source
}: FileScreenProps) {
  const commenting = useCommenting(sheet, onSheetChange);
  const name = path.slice(path.lastIndexOf("/") + 1);
  const isMedia = content.status === "image" || content.status === "pdf";
  const text = content.status === "text" ? content.text : null;
  const folder = folderOf(path);
  let body: ReactNode;
  if (cannotOpen) {
    body = (
      <PanelEmptyState
        icon={CircleArrowUp}
        title="No file to show"
        description={cannotOpen}
      />
    );
  } else if (content.status === "error") {
    body = (
      <PanelErrorState
        title={`Couldn't open ${name}`}
        error={content.error}
        onRetry={onReload}
      />
    );
  } else if (content.status === "locked") {
    body = (
      <PanelEmptyState
        icon={Lock}
        title={`${name} is locked`}
        description={content.why}
      />
    );
  } else if (content.status === "loading") {
    body = connection.phase !== "offline" && (
      <Loading progress={content.progress} />
    );
  } else if (content.status === "pdf") {
    body = <PdfView data={content.bytes} name={name} canOpenOutside={false} />;
  } else if (content.status === "image") {
    body = (
      <ImageView src={content.url} alt={name} byteSize={content.bytes.length} />
    );
  } else if (content.text.isBinary) {
    body = (
      <PanelEmptyState
        icon={FileQuestion}
        title="Binary file"
        description="This file isn't text, so it can't be shown here."
      />
    );
  } else if (content.text.lineCount === 0) {
    body = (
      <PanelEmptyState
        icon={FileQuestion}
        title="Empty file"
        description="There's nothing in it."
      />
    );
  } else if (mode === "preview") {
    body = (
      <VStack padding={4} xstyle={styles.selectable}>
        <LinkBaseContext value={folder === "." ? "" : folder}>
          <Markdown content={content.text.text} isDocument />
        </LinkBaseContext>
      </VStack>
    );
  } else {
    body = <Source {...source} touch={commenting.touch} text={content.text} />;
  }

  return (
    <TouchPromptsContext value={true}>
      <MobileScreen
        title={name}
        subtitle={[folder, change].filter((s) => s && s !== ".").join(" · ")}
        onBack={onBack}
        padding={0}
        isScrollable={!isMedia}
        end={
          <HStack>
            {onShowDiff && (
              <IconButton
                variant="ghost"
                size="lg"
                label="Show its diff"
                icon={<FileDiff size={24} />}
                onClick={onShowDiff}
              />
            )}
            {onMention && (
              <IconButton
                variant="ghost"
                size="lg"
                label="Mention in thread"
                icon={<AtSign size={24} />}
                onClick={onMention}
              />
            )}
          </HStack>
        }
        footer={
          text &&
          text.pageCount > 1 && <Pages text={text} onChange={onPageChange} />
        }
      >
        <ConnectionBanner
          connection={connection}
          onRetry={onRetry}
          onConnect={onConnect}
        />
        {problem && (
          <Banner
            // One that comes after a dismissed one shows again.
            key={problem}
            status="error"
            container="section"
            collapsible={false}
            title={problem}
            isDismissable
            onDismiss={onDismissProblem}
          />
        )}
        {text?.isCut && (
          <Banner
            status="info"
            container="section"
            collapsible={false}
            title="A line here is too long, and is cut"
          />
        )}
        {mode && !cannotOpen && content.status !== "locked" && (
          <TabList
            size="lg"
            layout="fill"
            hasDivider
            value={mode}
            onChange={(next) => {
              if (next === "preview" || next === "source") onModeChange(next);
            }}
          >
            <Tab value="preview" label="Preview" />
            <Tab value="source" label="Source" />
          </TabList>
        )}
        {isMedia ? <VStack xstyle={styles.media}>{body}</VStack> : body}
        <CommentSheets
          {...commenting.sheets}
          comments={source.comments}
          onAdd={source.onAdd}
          onEdit={source.onEdit}
          onDelete={source.onDelete}
        />
      </MobileScreen>
    </TouchPromptsContext>
  );
}

function Loading({
  progress,
}: {
  progress: { done: number; size: number } | undefined;
}) {
  return (
    <VStack gap={2} hAlign="center" padding={6}>
      <Spinner size="sm" aria-label="Loading" />
      {progress && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {`${Math.round(progress.done * 100)}% of ${formatBytes(progress.size)}`}
        </Text>
      )}
    </VStack>
  );
}

const lineCount = (n: number) => n.toLocaleString("en");

function Pages({
  text: { text, page, pageCount, firstLine, lineCount: all },
  onChange,
}: {
  text: FileText;
  onChange: (page: number) => void;
}) {
  const lastLine = firstLine + text.split("\n").length - 1;
  return (
    <HStack gap={2} align="center" hAlign="between">
      <IconButton
        variant="ghost"
        size="lg"
        label="Previous lines"
        icon={<ChevronLeft size={24} />}
        isDisabled={page === 0}
        onClick={() => onChange(page - 1)}
      />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {`Lines ${lineCount(firstLine)}–${lineCount(lastLine)} of ${lineCount(all)}`}
      </Text>
      <IconButton
        variant="ghost"
        size="lg"
        label="Next lines"
        icon={<ChevronRight size={24} />}
        isDisabled={page >= pageCount - 1}
        onClick={() => onChange(page + 1)}
      />
    </HStack>
  );
}

function Source({
  text: { path, text, page, firstLine },
  marked,
  comments,
  isReadOnly,
  touch,
  onAdd,
  onEdit,
  onDelete,
}: Pick<
  FileScreenProps,
  "marked" | "comments" | "isReadOnly" | "onAdd" | "onEdit" | "onDelete"
> & { text: FileText; touch: TouchReview }) {
  const top = useRef<HTMLDivElement>(null);
  const start = marked?.startLine ?? 0;
  const shown = useRef<number | null>(null);
  // At the lines it was opened for, then at each other page's first.
  useEffect(() => {
    const isFirst = shown.current === null;
    if (shown.current === page) return;
    shown.current = page;
    const row = isFirst ? start - firstLine : 0;
    if (isFirst && row <= 0) return;
    top.current
      ?.querySelector(`[data-diff-row="${row}"]`)
      ?.scrollIntoView({ block: isFirst ? "center" : "start" });
  }, [page, firstLine, start]);

  const lastLine = firstLine + text.split("\n").length - 1;
  const isHere = (comment: HostComment) => {
    // Those are on what the file had before: they're in its diff.
    if (comment.isRemoved) return false;
    const { startLine, endLine, outdated } = anchorOf(comment);
    return outdated || (endLine >= firstLine && startLine <= lastLine);
  };
  return (
    <VStack ref={top} xstyle={styles.selectable}>
      <FileLines
        // What's being written is about this page's lines.
        key={page}
        path={path}
        text={text}
        firstLine={firstLine}
        marked={marked}
        review={{
          isReadOnly,
          comments: comments
            .filter(isHere)
            .map((comment) => ({ comment, anchor: anchorOf(comment) })),
          onAdd,
          onEdit,
          onDelete,
          touch,
        }}
      />
    </VStack>
  );
}
