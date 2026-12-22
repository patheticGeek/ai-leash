import type { GitDiffFile } from "@ai-leash/core/types";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  FileDiff,
  FolderX,
} from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";
import MetaText from "@/ui/MetaText";
import { qk } from "../../data/keys";
import { mediaTypeFor } from "../../lib/fileKinds";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { api } from "../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../store";
import { localStorageJson } from "../../store/localStorageJson";
import { CodeBlock } from "../../ui/CodeBlock";
import { gitMarker } from "../side-panel/tabs/gitStatus";
import {
  PanelEmptyState,
  PanelErrorState,
  SkeletonRows,
} from "../side-panel/tabs/PanelListState";
import {
  DIFF_SOURCES,
  type DiffSourceKind,
  isDiffSourceKind,
  splitPath,
} from "./diffModel";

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
  // An open file's row stays at the top while its diff is in view; it
  // sticks within its own file, so the next file's row pushes it away.
  stickyRow: {
    position: "sticky",
    top: 0,
    zIndex: 1,
    backgroundColor: colorVars["--color-background-body"],
  },
  // The body turns text selection off app-wide (`index.css`); code is
  // meant to be selected and copied.
  selectable: { userSelect: "text", WebkitUserSelect: "text" },
  // CodeBlock pads its code (and bleeds its row tints) by `--spacing-4` on
  // each side; half that keeps a narrow side panel's diff on the code.
  // Scoped to these blocks, so the theme's spacing is untouched elsewhere.
  // (`minWidth: 0` just lets the block shrink in its column; it's here
  // because StyleX's types reject a style made only of a custom property.)
  tightCode: { "--spacing-4": spacingVars["--spacing-2"], minWidth: 0 },
});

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

// A file's row, in the Sub-agents tab's compact `ListItem` shape: its
// change letter (its kind and staging on hover), its checkout-relative
// path on one line (in full, with where a rename came from, on hover), +/-
// counts, an open-in-editor icon and the expand chevron on
// the same line. Clicking the row opens or closes its hunks below it.
function FileRow({
  file,
  checkoutPath,
  isOpen,
  onToggle,
}: {
  file: GitDiffFile;
  checkoutPath: string;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const openFile = useAppStore((s) => s.openFile);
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
  return (
    <List
      density="compact"
      edge="padded"
      xstyle={isOpen ? styles.stickyRow : undefined}
    >
      <ListItem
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
            {file.change !== "deleted" &&
              // A binary file opens only if it's an image or PDF.
              (!file.isBinary || !!mediaTypeFor(file.path)) && (
                <IconButton
                  variant="ghost"
                  size="sm"
                  label="Open file"
                  tooltip="Open file"
                  icon={<Icon icon={ExternalLink} size="sm" />}
                  onClick={() => openFile(file.path, name)}
                />
              )}
            <Icon
              icon={isOpen ? ChevronDown : ChevronRight}
              size="sm"
              color="secondary"
            />
          </HStack>
        }
      />
    </List>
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

function DiffFiles({
  files,
  checkoutPath,
  isOpen: isFileOpen,
  setToggled,
}: {
  files: GitDiffFile[];
  checkoutPath: string;
  isOpen: (file: GitDiffFile) => boolean;
  setToggled: (
    update: (prev: Record<string, boolean>) => Record<string, boolean>,
  ) => void;
}) {
  return (
    <VStack gap={0}>
      {files.map((file, i) => {
        const isOpen = isFileOpen(file);
        return (
          <VStack key={file.path} gap={0}>
            {i > 0 && <Divider />}
            <FileRow
              file={file}
              checkoutPath={checkoutPath}
              isOpen={isOpen}
              onToggle={() =>
                setToggled((prev) => ({ ...prev, [file.path]: !isOpen }))
              }
            />
            {/* Mounted only while open: a closed file costs nothing. */}
            {isOpen && <FileHunks file={file} />}
          </VStack>
        );
      })}
    </VStack>
  );
}

function Diff({ checkoutPath }: { checkoutPath: string }) {
  const [source, setSource] = useState<DiffSourceKind>(() => {
    const saved = localStorageJson.read<unknown>(LS_KEYS.diffSource, null);
    return isDiffSourceKind(saved) ? saved : "uncommitted";
  });
  // The selector shows a pick at once; the (possibly large) list for it
  // renders behind, interruptibly, so the click never waits on it.
  const shownSource = useDeferredValue(source);
  const diff = useQuery({
    queryKey: qk.gitDiff(checkoutPath, shownSource),
    queryFn: () => api.gitDiff(checkoutPath, { kind: shownSource }),
  });
  const files = diff.data?.files ?? [];
  // Files start closed (a closed file mounts no code block, so a big diff
  // stays cheap); this holds the ones opened, one by one or all at once.
  // Cleared when the source changes.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const isOpen = (file: GitDiffFile) => toggled[file.path] ?? false;
  // Collapse all while any file is open; expand all only once none is.
  const anyOpen = files.some(isOpen);
  const sourceDef = DIFF_SOURCES.find((s) => s.value === shownSource);
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);

  let body: ReactNode;
  if (diff.isPending) {
    body = <SkeletonRows />;
  } else if (diff.isError) {
    body = (
      <PanelErrorState
        title="Couldn't read the diff"
        error={diff.error}
        onRetry={() => void diff.refetch()}
      />
    );
  } else if (diff.data === null) {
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
        description={sourceDef?.emptyText ?? "Nothing to show."}
      />
    );
  } else {
    body = (
      <DiffFiles
        files={files}
        checkoutPath={checkoutPath}
        isOpen={isOpen}
        setToggled={setToggled}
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
                  setSource(v);
                  setToggled({});
                  localStorageJson.write(LS_KEYS.diffSource, v);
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
                  {diff.data?.base && (
                    <Text
                      type="supporting"
                      color="secondary"
                      maxLines={1}
                      justify="end"
                      xstyle={styles.base}
                    >
                      vs {diff.data.base}
                    </Text>
                  )}
                  <MetaText color="secondary">
                    {files.length === 1 ? "1 file" : `${files.length} files`}
                  </MetaText>
                  <Counts additions={additions} deletions={deletions} />
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={anyOpen ? "Collapse all" : "Expand all"}
                    tooltip={anyOpen ? "Collapse all" : "Expand all"}
                    icon={
                      <Icon
                        icon={anyOpen ? ChevronsDownUp : ChevronsUpDown}
                        size="sm"
                      />
                    }
                    onClick={() =>
                      setToggled(() =>
                        Object.fromEntries(
                          files.map((f) => [f.path, !anyOpen]),
                        ),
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

// The side panel's Diff tab: what changed in the focused thread's
// checkout (primary or worktree, like Files), against the base picked at
// the top. Refreshes with the Files tab's git status
// (`useGitStatusInvalidator`).
export default function DiffTab() {
  const checkoutPath = useActiveCheckoutPath();
  if (!checkoutPath) {
    return (
      <PanelEmptyState
        icon={FileDiff}
        title="No checkout"
        description="Open a project thread to see its changes."
      />
    );
  }
  return <Diff key={checkoutPath} checkoutPath={checkoutPath} />;
}
