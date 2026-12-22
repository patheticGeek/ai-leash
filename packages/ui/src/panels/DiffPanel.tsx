import type { GitDiff, GitDiffFile } from "@ai-leash/core/types";
import {
  DIFF_SOURCES,
  type DiffSourceKind,
  gitMarker,
  isDiffSourceKind,
  splitPath,
} from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  FileDiff,
  FolderX,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { CodeBlock } from "../primitives/CodeBlock";
import MetaText from "../primitives/MetaText";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { type UseRowListReturn, useRowList } from "../primitives/useRowList";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "./PanelStates";

const styles = stylex.create({
  // The toolbar sizes its end lane to its controls' full width, so a long
  // base branch would push the counts and the expand button out of the
  // panel. The base takes no width of its own (`width: 0`) and grows into
  // what's left, truncating with a tooltip; the lane fills its line.
  toolbarEnd: { flexGrow: 1, minWidth: 0 },
  base: { width: 0, flexGrow: 1 },
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
  counts: { marginInlineStart: "auto", flexShrink: 0 },
  row: { paddingInline: spacingVars["--spacing-2"] },
  // An open file's row stays at the top while its diff is in view; it
  // sticks within its own file, so the next file's row pushes it away.
  stickyRow: {
    position: "sticky",
    top: 0,
    zIndex: 1,
    backgroundColor: colorVars["--color-background-body"],
  },
  // The body turns text selection off app-wide; code is meant to be selected
  // and copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
  // CodeBlock pads its code (and bleeds its row tints) by `--spacing-4` on
  // each side; half that keeps a narrow side panel's diff on the code.
  // Scoped to these blocks, so the theme's spacing is untouched elsewhere.
  // (`minWidth: 0` just lets the block shrink in its column; it's here
  // because StyleX's types reject a style made only of a custom property.)
  tightCode: { "--spacing-4": spacingVars["--spacing-2"], minWidth: 0 },
});

export interface DiffPanelProps {
  checkoutPath: string;
  // What's picked, and what `diff` is of (they differ while a pick's list
  // renders behind it).
  source: DiffSourceKind;
  shownSource?: DiffSourceKind;
  onSourceChange: (source: DiffSourceKind) => void;
  // Undefined while it loads; null when the checkout isn't a git repository.
  diff: GitDiff | null | undefined;
  error?: unknown;
  onRetry: () => void;
  // False for a file no tab can show; a deleted one is never offered.
  canOpenFile: (file: GitDiffFile) => boolean;
  onOpenFile: (path: string, name: string) => void;
}

// The side panel's Diff tab: what changed in a checkout, against the base
// picked at the top, as one list of files that open to their hunks. The list
// is a tree to the keyboard: ↑ ↓ move between files, Enter, → and ← open and
// close one, and "Open file" is in the row's menu.
export function DiffPanel({
  checkoutPath,
  source,
  shownSource = source,
  onSourceChange,
  diff,
  error,
  onRetry,
  canOpenFile,
  onOpenFile,
}: DiffPanelProps) {
  const files = diff?.files ?? [];
  // Files start closed (a closed file mounts no code block, so a big diff
  // stays cheap); this holds the ones opened, one by one or all at once.
  // Cleared when the source changes.
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (file: GitDiffFile) => openPaths.has(file.path);
  // Collapse all while any file is open; expand all only once none is.
  const isAnyOpen = files.some(isOpen);
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);

  const setOpen = (path: string, open: boolean) =>
    setOpenPaths((prev) => {
      const next = new Set(prev);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });

  let body: ReactNode;
  if (error != null) {
    body = (
      <PanelErrorState
        title="Couldn't read the diff"
        error={error}
        onRetry={onRetry}
      />
    );
  } else if (diff === undefined) {
    body = <PanelSkeletonRows />;
  } else if (diff === null) {
    body = (
      <PanelEmptyState
        icon={FolderX}
        title="Not a git repository"
        description="This checkout isn't tracked by git, so there's nothing to diff."
      />
    );
  } else if (files.length === 0) {
    body = (
      <PanelEmptyState
        icon={FileDiff}
        title="No changes"
        description={
          DIFF_SOURCES.find((s) => s.value === shownSource)?.emptyText ??
          "Nothing to show."
        }
      />
    );
  } else {
    body = (
      <DiffFiles
        files={files}
        checkoutPath={checkoutPath}
        openPaths={openPaths}
        onOpenChange={setOpen}
        canOpenFile={canOpenFile}
        onOpenFile={onOpenFile}
      />
    );
  }

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader padding={0}>
          <Toolbar
            label="Diff"
            size="sm"
            dividers={["bottom"]}
            startContent={
              <Selector
                label="Compare"
                isLabelHidden
                size="sm"
                variant="ghost"
                value={source}
                onChange={(v) => {
                  if (!isDiffSourceKind(v)) return;
                  setOpenPaths(new Set());
                  onSourceChange(v);
                }}
                options={DIFF_SOURCES.map(({ value, label }) => ({
                  value,
                  label,
                }))}
              />
            }
            endContent={
              files.length > 0 && (
                // A long base branch truncates; the file count stays on one
                // line and the counts and button stay in the panel.
                <HStack gap={2} vAlign="center" xstyle={styles.toolbarEnd}>
                  {diff?.base && (
                    <Text
                      type="supporting"
                      color="secondary"
                      maxLines={1}
                      justify="end"
                      xstyle={styles.base}
                    >
                      vs {diff.base}
                    </Text>
                  )}
                  <MetaText color="secondary">
                    {files.length === 1 ? "1 file" : `${files.length} files`}
                  </MetaText>
                  <Counts additions={additions} deletions={deletions} />
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={isAnyOpen ? "Collapse all" : "Expand all"}
                    tooltip={isAnyOpen ? "Collapse all" : "Expand all"}
                    icon={
                      <Icon
                        icon={isAnyOpen ? ChevronsDownUp : ChevronsUpDown}
                        size="sm"
                      />
                    }
                    onClick={() =>
                      setOpenPaths(
                        new Set(isAnyOpen ? [] : files.map((f) => f.path)),
                      )
                    }
                  />
                </HStack>
              )
            }
          />
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={0} isScrollable>
          {body}
        </LayoutContent>
      }
    />
  );
}

// The Diff tab of a thread with no checkout.
export function NoDiffPanel() {
  return (
    <PanelEmptyState
      icon={FileDiff}
      title="No checkout"
      description="Open a project thread to see its changes."
    />
  );
}

function DiffFiles({
  files,
  checkoutPath,
  openPaths,
  onOpenChange,
  canOpenFile,
  onOpenFile,
}: {
  files: readonly GitDiffFile[];
  checkoutPath: string;
  openPaths: ReadonlySet<string>;
  onOpenChange: (path: string, isOpen: boolean) => void;
  canOpenFile: (file: GitDiffFile) => boolean;
  onOpenFile: (path: string, name: string) => void;
}) {
  const list = useRowList({
    ids: files.map((f) => f.path),
    selection: "none",
    role: "tree",
    onActivate: (path) => onOpenChange(path, !openPaths.has(path)),
    onExpandedChange: onOpenChange,
  });
  return (
    <VStack {...list.listProps} aria-label="Changed files" gap={0}>
      {files.map((file, index) => {
        const isOpen = openPaths.has(file.path);
        return (
          <VStack key={file.path} gap={0}>
            {index > 0 && <Divider />}
            <VStack xstyle={[styles.row, isOpen && styles.stickyRow]}>
              <FileRow
                file={file}
                checkoutPath={checkoutPath}
                isOpen={isOpen}
                rowProps={(label, hasMenu) =>
                  list.getRowProps(file.path, {
                    label,
                    posInSet: index + 1,
                    setSize: files.length,
                    isExpanded: isOpen,
                    hasMenu,
                  })
                }
                onToggle={() => onOpenChange(file.path, !isOpen)}
                onOpenFile={
                  file.change !== "deleted" && canOpenFile(file)
                    ? (name) => onOpenFile(file.path, name)
                    : undefined
                }
              />
            </VStack>
            {/* Mounted only while open: a closed file costs nothing. */}
            {isOpen && <FileHunks file={file} />}
          </VStack>
        );
      })}
    </VStack>
  );
}

// A file's row, in the panel lists' compact `Item` shape: its change letter
// (its kind and staging on hover), its checkout-relative path on one line
// (in full, with where a rename came from, on hover), +/- counts, and the
// chevron. "Open file" shows beside it on hover or focus.
function FileRow({
  file,
  checkoutPath,
  isOpen,
  rowProps,
  onToggle,
  onOpenFile,
}: {
  file: GitDiffFile;
  checkoutPath: string;
  isOpen: boolean;
  rowProps: (
    label: string,
    hasMenu: boolean,
  ) => ReturnType<UseRowListReturn["getRowProps"]>;
  onToggle: () => void;
  onOpenFile?: (name: string) => void;
}) {
  const marker = gitMarker({
    change: file.change,
    isStaged: file.staging === "staged",
  });
  const markerLabel =
    file.staging === "partly"
      ? `${marker.label} (partly staged)`
      : marker.label;
  const { name, rel } = splitPath(checkoutPath, file.path);
  const fullPath = file.origPath
    ? `${rel} (from ${splitPath(checkoutPath, file.origPath).rel})`
    : rel;
  const actions: RowAction[] = onOpenFile
    ? [
        {
          id: "open",
          label: "Open file",
          icon: ExternalLink,
          isInline: true,
          onSelect: () => onOpenFile(name),
        },
      ]
    : [];
  return (
    <RowFrame rowId={file.path} menuLabel="File options" actions={actions}>
      {({ actions: buttons, revealProps }) => (
        <Item
          {...revealProps}
          {...rowProps(rel, actions.length > 0)}
          density="compact"
          xstyle={rowFocusStyles.ring}
          onClick={onToggle}
          startContent={
            <Tooltip content={markerLabel} hasHoverIndication={false}>
              <Text
                type="code"
                size="xsm"
                aria-label={markerLabel}
                xstyle={styles[marker.tone]}
              >
                {marker.letter}
              </Text>
            </Tooltip>
          }
          label={
            <Tooltip content={fullPath} hasHoverIndication={false}>
              <Text maxLines={1}>{rel}</Text>
            </Tooltip>
          }
          endContent={
            <HStack gap={1} vAlign="center">
              <Counts additions={file.additions} deletions={file.deletions} />
              {buttons}
              <Icon
                icon={isOpen ? ChevronDown : ChevronRight}
                size="sm"
                color="secondary"
              />
            </HStack>
          }
        />
      )}
    </RowFrame>
  );
}

function Counts({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  return (
    <HStack gap={1.5} vAlign="center" xstyle={styles.counts}>
      <Text type="code" size="xsm" xstyle={styles.success}>
        +{additions}
      </Text>
      <Text type="code" size="xsm" xstyle={styles.error}>
        −{deletions}
      </Text>
    </HStack>
  );
}

// An open file's diff: every hunk, `@@` lines included, in one code block
// with no header, so the whole file scrolls as one. Or why there's none.
function FileHunks({ file }: { file: GitDiffFile }) {
  let note: string | null = null;
  if (file.isBinary) note = "Binary file, not shown.";
  else if (file.isTooLarge) note = "Too large to show here.";
  else if (file.hunks.length === 0) note = "No line changes (mode only).";
  return (
    <VStack
      gap={1}
      paddingInline={1}
      paddingBlockEnd={1}
      xstyle={styles.selectable}
    >
      {note ? (
        <Text type="supporting" color="secondary">
          {note}
        </Text>
      ) : (
        <CodeBlock
          code={file.hunks.map((h) => `${h.header}\n${h.text}`).join("\n")}
          isDiff
          path={file.path}
          hasLanguageLabel={false}
          hasCopyButton={false}
          size="sm"
          container="section"
          width="100%"
          xstyle={styles.tightCode}
        />
      )}
    </VStack>
  );
}
