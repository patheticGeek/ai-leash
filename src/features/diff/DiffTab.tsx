import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { useQuery } from "@tanstack/react-query";
import { FileDiff, FolderX } from "lucide-react";
import { type ReactNode, useState } from "react";
import { qk } from "../../data/keys";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { api, type GitDiffFile } from "../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../store";
import { localStorageJson } from "../../store/localStorageJson";
import { gitMarker } from "../sidebar/tabs/gitStatus";
import {
  PanelEmptyState,
  PanelErrorState,
  SkeletonRows,
} from "../sidebar/tabs/PanelListState";
import {
  DIFF_SOURCES,
  type DiffSourceKind,
  diffLanguage,
  isDiffSourceKind,
  splitPath,
} from "./diffModel";

const styles = stylex.create({
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
  // The file row's name and folder share the trigger; the folder gives
  // way first.
  name: { flexShrink: 0, maxWidth: "70%" },
  counts: { marginInlineStart: "auto", flexShrink: 0 },
});

// Files open by default while the whole diff is small; past either limit
// they start closed and you open the ones you want.
const AUTO_OPEN_FILES = 12;
const AUTO_OPEN_LINES = 1500;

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

const STAGING_LABEL = {
  staged: "Staged",
  partly: "Partly staged",
  unstaged: null,
} as const;

function FileTrigger({
  file,
  checkoutPath,
}: {
  file: GitDiffFile;
  checkoutPath: string;
}) {
  const marker = gitMarker({
    change: file.change,
    isStaged: file.staging === "staged" || file.staging === "partly",
  });
  const { name, dir } = splitPath(checkoutPath, file.path);
  const staging = file.staging ? STAGING_LABEL[file.staging] : null;
  return (
    <HStack gap={2} vAlign="center">
      <Tooltip content={marker.label} hasHoverIndication={false}>
        <Text
          type="code"
          size="xsm"
          aria-label={marker.label}
          xstyle={styles[marker.tone]}
        >
          {marker.letter}
        </Text>
      </Tooltip>
      <Text maxLines={1} xstyle={styles.name}>
        {name}
      </Text>
      {dir && (
        <Text type="supporting" color="secondary" maxLines={1}>
          {dir}
        </Text>
      )}
      {staging && (
        <Text type="supporting" color="secondary">
          {staging}
        </Text>
      )}
      <Counts additions={file.additions} deletions={file.deletions} />
    </HStack>
  );
}

function FileBody({
  file,
  checkoutPath,
}: {
  file: GitDiffFile;
  checkoutPath: string;
}) {
  const openFile = useAppStore((s) => s.openFile);
  const { name } = splitPath(checkoutPath, file.path);
  const language = diffLanguage(file.path);
  let note: string | null = null;
  if (file.isBinary) note = "Binary file, not shown.";
  else if (file.isTooLarge) note = "Too large to show here.";
  else if (file.hunks.length === 0) note = "No line changes (mode only).";
  return (
    <VStack gap={2}>
      <HStack gap={2} vAlign="center">
        {file.change !== "deleted" && (
          <Button
            label="Open file"
            variant="ghost"
            size="sm"
            onClick={() => openFile(file.path, name)}
          />
        )}
        {file.origPath && (
          <Text type="supporting" color="secondary" maxLines={1}>
            Renamed from {splitPath(checkoutPath, file.origPath).rel}
          </Text>
        )}
      </HStack>
      {note ? (
        <Text type="supporting" color="secondary">
          {note}
        </Text>
      ) : (
        file.hunks.map((hunk, i) => (
          <CodeBlock
            // Hunks have no id of their own; their order is stable per diff.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={i}
            code={hunk.text}
            isDiff
            language={language}
            title={hunk.header}
            hasLanguageLabel={false}
            hasCopyButton={false}
            isCollapsible
            collapsibleThreshold={0}
            size="sm"
            container="section"
            width="100%"
          />
        ))
      )}
    </VStack>
  );
}

function DiffFiles({
  files,
  checkoutPath,
}: {
  files: GitDiffFile[];
  checkoutPath: string;
}) {
  // Only files whose open state was toggled; the rest follow the default.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const totalLines = files.reduce((n, f) => n + f.additions + f.deletions, 0);
  const openByDefault =
    files.length <= AUTO_OPEN_FILES && totalLines <= AUTO_OPEN_LINES;
  return (
    <VStack gap={3} padding={4}>
      {files.map((file, i) => {
        const isOpen = toggled[file.path] ?? openByDefault;
        return (
          <VStack key={file.path} gap={3}>
            {i > 0 && <Divider />}
            <Collapsible
              chevronPosition="start"
              isOpen={isOpen}
              onOpenChange={(open) =>
                setToggled((prev) => ({ ...prev, [file.path]: open }))
              }
              trigger={<FileTrigger file={file} checkoutPath={checkoutPath} />}
            >
              {/* Mounted only while open: a closed file costs nothing. */}
              {isOpen && <FileBody file={file} checkoutPath={checkoutPath} />}
            </Collapsible>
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
  const diff = useQuery({
    queryKey: qk.gitDiff(checkoutPath, source),
    queryFn: () => api.gitDiff(checkoutPath, { kind: source }),
  });
  const files = diff.data?.files ?? [];
  const sourceDef = DIFF_SOURCES.find((s) => s.value === source);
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
    // Keyed by source: a different comparison starts with its own open
    // files.
    body = <DiffFiles key={source} files={files} checkoutPath={checkoutPath} />;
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
                  localStorageJson.write(LS_KEYS.diffSource, v);
                }}
                options={DIFF_SOURCES.map(({ value, label, description }) => ({
                  value,
                  label,
                  description,
                }))}
              />
            }
            endContent={
              files.length > 0 && (
                <HStack gap={2} vAlign="center">
                  {diff.data?.base && (
                    <Text type="supporting" color="secondary" maxLines={1}>
                      vs {diff.data.base}
                    </Text>
                  )}
                  <Text type="supporting" color="secondary">
                    {files.length === 1 ? "1 file" : `${files.length} files`}
                  </Text>
                  <Counts additions={additions} deletions={deletions} />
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

// The side panel's Diff tab: what changed in the focused conversation's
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
        description="Open a project chat to see its changes."
      />
    );
  }
  return <Diff key={checkoutPath} checkoutPath={checkoutPath} />;
}
