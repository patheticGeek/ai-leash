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
  GitCompare,
  MessageSquare,
  RotateCw,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { ChangeLetter } from "../panels/DiffFileParts";
import { DiffLines, type DiffReview } from "../panels/DiffLines";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { TouchComment } from "../panels/TouchComment";
import type { TouchReview } from "../panels/touchReview";
import { whyNoLines } from "../panels/whyNoLines";
import { rowFocusStyles } from "../primitives/rowActions";
import { useRowList } from "../primitives/useRowList";
import { TouchPromptsContext } from "../thread/promptContext";
import { AccessLine } from "./AccessLine";
import { anchorOf } from "./anchorOf";
import { CommentSheets } from "./CommentSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import { type DiffSheet, useCommenting } from "./commentSheets";
import type { MobileConnection } from "./computers";
import { countComments } from "./countComments";
import { DiffCounts } from "./DiffCounts";
import { diffSummary } from "./diffTool";
import { MobileScreen } from "./MobileScreen";
import { PhoneNote, PhoneRows, PhoneSection, RadioRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet, SheetForm } from "./PhoneSheet";
import { phoneRow } from "./phoneRowStyles";
import { useCloseWhen } from "./useCloseWhen";

const styles = stylex.create({
  // While its lines are in view.
  stickyRow: {
    position: "sticky",
    top: 0,
    zIndex: 2,
    backgroundColor: colorVars["--color-background-body"],
  },
  letter: { width: spacingVars["--spacing-6"], textAlign: "center" },
  // The page has it off; what's on the lines can be copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
});

const ABOUT_SOURCE: Record<DiffSourceKind, string> = {
  uncommitted: "What isn't in a commit yet",
  branch: "All that's new since the default branch",
};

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
  sheet: DiffSheet | null;
  onSheetChange: OnSheetChange<DiffSheet>;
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
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
  ...list
}: DiffScreenProps) {
  const files = diff?.files ?? [];
  const commenting = useCommenting(sheet, onSheetChange);
  const sourceLabel = DIFF_SOURCES.find((s) => s.value === source)?.label ?? "";
  const isAnyOpen = files.some((f) => openPaths.has(f.path));

  // They were sent or deleted elsewhere.
  useCloseWhen(sheet === "review" && !sending, () => onSheetChange(null));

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
        touch={commenting.touch}
      />
    );
  } else if (error) {
    body = (
      <PanelErrorState
        title="Couldn't read the diff"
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
            <HStack>
              <IconButton
                variant="ghost"
                size="lg"
                label="Refresh"
                icon={<RotateCw size={24} />}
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
                    <ChevronsDownUp size={24} />
                  ) : (
                    <ChevronsUpDown size={24} />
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
            <Button
              variant="primary"
              size="lg"
              width="100%"
              label={sendLabel(sending, list.comments.length)}
              aria-haspopup="dialog"
              isLoading={sending.isSending}
              onClick={() => onSheetChange("review")}
            />
          ) : (
            cannotComment &&
            !cannotOpen && (
              <AccessLine
                reason={cannotComment}
                isOpen={sheet === "access"}
                onOpenChange={(isOpen) =>
                  onSheetChange(isOpen ? "access" : null)
                }
              />
            )
          )
        }
      >
        <ConnectionBanner
          connection={connection}
          onRetry={onRetry}
          onConnect={onConnect}
        />
        {problem && sheet !== "review" && (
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
          <PhoneRows
            label="What's compared"
            rows={[
              {
                id: "compare",
                label: `Compare: ${sourceLabel}`,
                title: sourceLabel,
                description: comparison(diff),
                icon: GitCompare,
                hasChevron: true,
              },
            ]}
            onActivate={() => onSheetChange("compare")}
          />
        )}
        <Divider />
        {body}
        <PhoneSheet
          isOpen={sheet === "compare"}
          onClose={() => onSheetChange(null)}
          title="Compare"
        >
          <RadioRows
            label="Compare"
            rows={DIFF_SOURCES.map(({ value, label }) => ({
              value,
              name: label,
              description: ABOUT_SOURCE[value],
            }))}
            value={source}
            onChange={(next) => {
              if (isDiffSourceKind(next)) onSourceChange(next);
              onSheetChange(null);
            }}
          />
        </PhoneSheet>
        <PhoneSheet
          isOpen={sheet === "review" && sending !== null}
          onClose={() => onSheetChange(null)}
          title="Send review"
          isForm
        >
          {sending && (
            <SendReview
              {...sending}
              count={list.comments.length}
              to={subtitle}
              problem={problem}
            />
          )}
        </PhoneSheet>
        <CommentSheets
          {...commenting.sheets}
          comments={list.comments}
          onAdd={list.onAdd}
          onEdit={list.onEdit}
          onDelete={list.onDelete}
        />
      </MobileScreen>
    </TouchPromptsContext>
  );
}

// What it's compared with, as the desktop's own summary has it, and how much
// changed.
const comparison = (diff: HostDiff | null | undefined) =>
  [
    diff?.base && `vs ${diff.base}`,
    diff && diff.files.length > 0 && diffSummary(diff),
  ]
    .filter(Boolean)
    .join(" · ") || "Compare";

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
  touch,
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
> & { diff: HostDiff; isReadOnly: boolean; touch: TouchReview }) {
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
    touch,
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
          const from = file.origPath ? `from ${file.origPath}` : dir;
          return (
            <VStack
              key={path}
              ref={path === startPath ? start : undefined}
              gap={0}
            >
              <VStack xstyle={isOpen && styles.stickyRow}>
                <Item
                  {...rows.getRowProps(path, {
                    label: rel,
                    posInSet: index + 1,
                    setSize: files.length,
                    isExpanded: isOpen,
                  })}
                  xstyle={[rowFocusStyles.ring, phoneRow.base, phoneRow.tall]}
                  onClick={() => toggle(path)}
                  startContent={
                    <VStack xstyle={styles.letter}>
                      <ChangeLetter file={file} size="base" />
                    </VStack>
                  }
                  label={name}
                  labelLines={1}
                  description={from || undefined}
                  descriptionLines={1}
                  endContent={
                    <HStack gap={2} align="center">
                      {count > 0 && (
                        <Badge
                          icon={<Icon icon={MessageSquare} size="xsm" />}
                          label={String(count)}
                          aria-label={countComments(count)}
                        />
                      )}
                      <DiffCounts
                        additions={file.additions}
                        deletions={file.deletions}
                      />
                      <Icon
                        icon={isOpen ? ChevronDown : ChevronRight}
                        size="md"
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
        <PhoneSection title="On other files">
          {elsewhere.map((comment) => {
            const { startLine, endLine, outdated } = anchorOf(comment);
            return (
              <VStack
                key={comment.id}
                role="group"
                aria-label={`Comment on ${comment.path}`}
              >
                <PhoneNote>{comment.path}</PhoneNote>
                <TouchComment
                  startLine={startLine}
                  endLine={endLine}
                  isOutdated={outdated}
                  isRemoved={comment.isRemoved}
                  body={comment.body}
                  onOpen={
                    isReadOnly
                      ? undefined
                      : () => touch.onOpenComment(comment.id)
                  }
                />
              </VStack>
            );
          })}
        </PhoneSection>
      )}
    </VStack>
  );
}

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

const sendLabel = ({ isQueued }: ReviewSending, count: number) =>
  `${isQueued ? "Queue" : "Send"} review (${count})`;

function SendReview({
  count,
  to,
  problem,
  ...sending
}: ReviewSending & { count: number; to: string; problem: string | null }) {
  const { note, onNoteChange, attachmentCount, onSend, isSending } = sending;
  return (
    <>
      <PhoneNote>
        {`${countComments(count)} ${count === 1 ? "goes" : "go"} to “${to}” as one message.`}
        {attachmentCount > 0 &&
          (attachmentCount === 1
            ? " The file you attached in the thread goes with it."
            : ` The ${attachmentCount} files you attached in the thread go with it.`)}
      </PhoneNote>
      <SheetForm>
        {problem && (
          <Banner status="error" collapsible={false} title={problem} />
        )}
        <TextArea
          label="Overall note (optional)"
          width="100%"
          rows={3}
          value={note}
          onChange={onNoteChange}
          isDisabled={isSending}
        />
        <Button
          variant="primary"
          size="lg"
          width="100%"
          label={sendLabel(sending, count)}
          isLoading={isSending}
          onClick={onSend}
        />
      </SheetForm>
    </>
  );
}
