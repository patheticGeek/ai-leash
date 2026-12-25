import type { HostComment, HostDiff, HostDiffFile } from "@ai-leash/core/host";
import {
  DIFF_SOURCES,
  type DiffSourceKind,
  isDiffSourceKind,
  splitPath,
} from "@ai-leash/core/workspace";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { Selector } from "@astryxdesign/core/Selector";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleArrowUp,
  FileDiff,
  FolderX,
  MessageSquare,
  RotateCw,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { CommentThread } from "../panels/CommentThread";
import { ChangeLetter, Counts } from "../panels/DiffFileParts";
import { DiffLines, type DiffReview } from "../panels/DiffLines";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { whyNoLines } from "../panels/whyNoLines";
import { MetaText } from "../primitives";
import { rowFocusStyles } from "../primitives/rowActions";
import { useRowList } from "../primitives/useRowList";
import { TouchPromptsContext } from "../thread/promptContext";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { filesChanged } from "./diffTool";
import { MobileScreen } from "./MobileScreen";

const styles = stylex.create({
  bar: {
    paddingInline: spacingVars["--spacing-2"],
    paddingBlock: spacingVars["--spacing-1"],
  },
  row: {
    paddingInline: spacingVars["--spacing-2"],
    paddingBlock: spacingVars["--spacing-1"],
  },
  // While its lines are in view.
  stickyRow: {
    position: "sticky",
    top: 0,
    zIndex: 2,
    backgroundColor: colorVars["--color-background-body"],
  },
  // The page has it off; what's on the lines can be copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
});

/** An open file's lines. */
export interface OpenedFile {
  // Undefined while they load, null once nothing in it changed any more.
  file: HostDiffFile | null | undefined;
  // Why there are none, or none newer.
  error: string | null;
}

/** The comments that aren't sent yet, on their way to the thread's agent. */
export interface ReviewSending {
  // Goes with them, at the end.
  note: string;
  onNoteChange: (note: string) => void;
  // Files that were attached to the thread's next message go too.
  attachmentCount: number;
  onSend: () => void;
  isSending: boolean;
  // It waits for the turn that runs.
  isQueued: boolean;
}

export interface DiffScreenProps
  extends Pick<DiffReview, "onAdd" | "onEdit" | "onDelete"> {
  connection: MobileConnection;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  // Why this computer has nothing to show here at all.
  cannotOpen?: string;
  // Why no comments can be written from here.
  cannotComment?: string;
  source: DiffSourceKind;
  onSourceChange: (source: DiffSourceKind) => void;
  // Undefined until it's known, null when git doesn't know the folder.
  diff: HostDiff | null | undefined;
  error: string | null;
  onReload: () => void;
  isReloading: boolean;
  // By their paths.
  openPaths: ReadonlySet<string>;
  onOpenPathsChange: (paths: ReadonlySet<string>) => void;
  openedFile: (path: string) => OpenedFile;
  onReloadFile: (path: string) => void;
  // The file to begin at.
  startPath?: string;
  comments: readonly HostComment[];
  // Null while there's nothing to send, or it can't be.
  sending: ReviewSending | null;
  // Something that wasn't done.
  problem: string | null;
  onDismissProblem: () => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// What changed in a checkout, on the phone: the desktop's Diff tab as a screen.
// The files open in place, and a line's number takes a comment.
export function DiffScreen({
  connection,
  subtitle,
  cannotOpen,
  cannotComment,
  source,
  onSourceChange,
  diff,
  error,
  onReload,
  isReloading,
  openPaths,
  onOpenPathsChange,
  sending,
  problem,
  onDismissProblem,
  onBack,
  onRetry,
  onConnect,
  ...list
}: DiffScreenProps) {
  const files = diff?.files ?? [];
  const isAnyOpen = files.some((f) => openPaths.has(f.path));

  let body: ReactNode;
  if (cannotOpen) {
    body = (
      <PanelEmptyState
        icon={CircleArrowUp}
        title="No diff to show"
        description={cannotOpen}
      />
    );
  } else if (diff === null) {
    body = (
      <PanelEmptyState
        icon={FolderX}
        title="Not a git repository"
        description="This folder isn't tracked by git, so there's nothing to compare."
      />
    );
  } else if (diff) {
    body = (
      <Files
        {...list}
        diff={diff}
        source={source}
        openPaths={openPaths}
        onOpenPathsChange={onOpenPathsChange}
        isReadOnly={cannotComment !== undefined}
      />
    );
  } else if (error) {
    body = (
      <PanelErrorState
        title="Couldn't load the diff"
        error={error}
        onRetry={onReload}
      />
    );
  } else if (connection.phase !== "offline") {
    body = <PanelSkeletonRows />;
  }

  return (
    <TouchPromptsContext value={true}>
      <MobileScreen
        title="Diff"
        subtitle={subtitle}
        onBack={onBack}
        padding={0}
        end={
          !cannotOpen && (
            <HStack gap={1}>
              <IconButton
                variant="ghost"
                size="lg"
                label="Refresh"
                icon={<RotateCw size={20} />}
                isLoading={isReloading}
                onClick={onReload}
              />
              <IconButton
                variant="ghost"
                size="lg"
                label={isAnyOpen ? "Collapse all" : "Expand all"}
                isDisabled={files.length === 0}
                icon={
                  isAnyOpen ? (
                    <ChevronsDownUp size={20} />
                  ) : (
                    <ChevronsUpDown size={20} />
                  )
                }
                onClick={() =>
                  onOpenPathsChange(
                    new Set(isAnyOpen ? [] : files.map((f) => f.path)),
                  )
                }
              />
            </HStack>
          )
        }
        footer={
          sending ? (
            <SendReview {...sending} count={list.comments.length} />
          ) : (
            cannotComment &&
            !cannotOpen && (
              <Text type="supporting" color="secondary" justify="center">
                {cannotComment}
              </Text>
            )
          )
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
        {diff && error && (
          <Banner
            status="warning"
            container="section"
            collapsible={false}
            title="This may be out of date"
            description={error}
          />
        )}
        {!cannotOpen && (
          <HStack gap={2} align="center" hAlign="between" xstyle={styles.bar}>
            <Selector
              label="Compare"
              isLabelHidden
              size="lg"
              variant="ghost"
              value={source}
              onChange={(next) => {
                if (isDiffSourceKind(next)) onSourceChange(next);
              }}
              options={DIFF_SOURCES.map(({ value, label }) => ({
                value,
                label,
              }))}
            />
            {diff && files.length > 0 && (
              <HStack gap={2} align="center">
                <MetaText color="secondary">{filesChanged(diff)}</MetaText>
                <Counts
                  additions={files.reduce((n, f) => n + f.additions, 0)}
                  deletions={files.reduce((n, f) => n + f.deletions, 0)}
                />
              </HStack>
            )}
          </HStack>
        )}
        <Divider />
        {body}
      </MobileScreen>
    </TouchPromptsContext>
  );
}

function Files({
  diff: { files },
  source,
  openPaths,
  onOpenPathsChange,
  openedFile,
  onReloadFile,
  startPath,
  comments,
  isReadOnly,
  onAdd,
  onEdit,
  onDelete,
}: Pick<
  DiffScreenProps,
  | "source"
  | "openPaths"
  | "onOpenPathsChange"
  | "openedFile"
  | "onReloadFile"
  | "startPath"
  | "comments"
  | "onAdd"
  | "onEdit"
  | "onDelete"
> & { diff: HostDiff; isReadOnly: boolean }) {
  const setOpen = (path: string, isOpen: boolean) => {
    const next = new Set(openPaths);
    if (isOpen) next.add(path);
    else next.delete(path);
    onOpenPathsChange(next);
  };
  const toggle = (path: string) => setOpen(path, !openPaths.has(path));
  const rows = useRowList({
    ids: files.map((f) => f.path),
    selection: "none",
    role: "tree",
    onActivate: toggle,
    onExpandedChange: setOpen,
  });

  const start = useRef<HTMLDivElement>(null);
  useEffect(() => {
    start.current?.scrollIntoView({ block: "start" });
  }, []);

  const review: DiffReview = {
    isReadOnly,
    comments: comments.map((comment) => ({
      comment,
      anchor: anchorOf(comment),
    })),
    onAdd,
    onEdit,
    onDelete,
  };
  const elsewhere = comments.filter(
    (c) => !files.some((f) => f.path === c.path),
  );
  return (
    <VStack gap={0}>
      {files.length === 0 && (
        <PanelEmptyState
          icon={FileDiff}
          title="No changes"
          description={
            DIFF_SOURCES.find((s) => s.value === source)?.emptyText ?? ""
          }
        />
      )}
      <VStack {...rows.listProps} aria-label="Changed files" gap={0}>
        {files.map((file, index) => {
          const { path } = file;
          const isOpen = openPaths.has(path);
          const { name, dir, rel } = splitPath("", path);
          const count = comments.filter((c) => c.path === path).length;
          return (
            <VStack
              key={path}
              ref={path === startPath ? start : undefined}
              gap={0}
            >
              <VStack xstyle={[styles.row, isOpen && styles.stickyRow]}>
                <Item
                  {...rows.getRowProps(path, {
                    label: rel,
                    posInSet: index + 1,
                    setSize: files.length,
                    isExpanded: isOpen,
                  })}
                  xstyle={rowFocusStyles.ring}
                  onClick={() => toggle(path)}
                  startContent={<ChangeLetter file={file} />}
                  label={<Text maxLines={1}>{name}</Text>}
                  description={
                    file.origPath ? `from ${file.origPath}` : dir || undefined
                  }
                  endContent={
                    <HStack gap={2} align="center">
                      {count > 0 && (
                        <Badge
                          icon={<Icon icon={MessageSquare} size="xsm" />}
                          label={String(count)}
                          aria-label={
                            count === 1 ? "1 comment" : `${count} comments`
                          }
                        />
                      )}
                      <Counts
                        additions={file.additions}
                        deletions={file.deletions}
                      />
                      <Icon
                        icon={isOpen ? ChevronDown : ChevronRight}
                        size="sm"
                        color="secondary"
                      />
                    </HStack>
                  }
                />
              </VStack>
              {isOpen && (
                <Lines
                  file={file}
                  opened={openedFile(path)}
                  onReload={() => onReloadFile(path)}
                  review={review}
                />
              )}
              <Divider />
            </VStack>
          );
        })}
      </VStack>
      {elsewhere.length > 0 && (
        <VStack gap={3} padding={3} role="group" aria-label="On other files">
          <Text type="label">On other files</Text>
          {elsewhere.map((comment) => {
            const { startLine, endLine, outdated } = anchorOf(comment);
            return (
              <VStack key={comment.id} gap={1}>
                <Text type="supporting" color="secondary" maxLines={1}>
                  {comment.path}
                </Text>
                <CommentThread
                  startLine={startLine}
                  endLine={endLine}
                  isOutdated={outdated}
                  isRemoved={comment.isRemoved}
                  body={comment.body}
                  isReadOnly={isReadOnly}
                  onSave={(body) => onEdit(comment.id, body)}
                  onDelete={() => onDelete(comment.id)}
                />
              </VStack>
            );
          })}
        </VStack>
      )}
    </VStack>
  );
}

/** The computer says where its lines are now, but for one just written. */
const anchorOf = ({ anchor, startLine, endLine }: HostComment) =>
  anchor ?? { startLine, endLine, outdated: false };

// An open file's lines, or why there are none.
function Lines({
  file,
  opened: { file: opened, error },
  onReload,
  review,
}: {
  file: HostDiffFile;
  opened: OpenedFile;
  onReload: () => void;
  review: DiffReview;
}) {
  // Those have none to wait for.
  const known = file.isBinary || file.isTooLarge ? file : opened;
  if (known === undefined) {
    return error ? (
      <PanelErrorState
        title="Couldn't load this file"
        error={error}
        onRetry={onReload}
      />
    ) : (
      <HStack hAlign="center" padding={4}>
        <Spinner size="sm" aria-label="Loading" />
      </HStack>
    );
  }
  const note = known
    ? whyNoLines(known)
    : "Nothing in it is different any more.";
  return note ? (
    <VStack padding={4}>
      <Text type="supporting" color="secondary">
        {note}
      </Text>
    </VStack>
  ) : (
    known && (
      <VStack xstyle={styles.selectable}>
        <DiffLines file={known} review={review} />
      </VStack>
    )
  );
}

function SendReview({
  note,
  onNoteChange,
  attachmentCount,
  onSend,
  isSending,
  isQueued,
  count,
}: ReviewSending & { count: number }) {
  return (
    <VStack gap={2}>
      <TextArea
        label="Overall note"
        isLabelHidden
        size="lg"
        rows={1}
        placeholder="Overall note (optional)"
        value={note}
        onChange={onNoteChange}
        isDisabled={isSending}
      />
      {attachmentCount > 0 && (
        <Text type="supporting" color="secondary">
          {attachmentCount === 1
            ? "The file you attached in the thread goes with it."
            : `The ${attachmentCount} files you attached in the thread go with it.`}
        </Text>
      )}
      <Button
        variant="primary"
        size="lg"
        label={`${isQueued ? "Queue" : "Send"} review (${count})`}
        icon={<Icon icon={MessageSquare} size="sm" />}
        isLoading={isSending}
        onClick={onSend}
      />
    </VStack>
  );
}
