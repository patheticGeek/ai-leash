import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { TreeList, type TreeListItemData } from "@astryxdesign/core/TreeList";
import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { useQueries, useQuery } from "@tanstack/react-query";
import { AtSign, FileText, Folder, Search } from "lucide-react";
import {
  type DragEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from "react";
import { qk } from "../../../data/keys";
import {
  MENTION_DRAG_TYPE,
  mentionToken,
  requestMention,
} from "../../../lib/mentions";
import { api, type DirEntryInfo } from "../../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../../store";
import {
  type GitStatusIndex,
  type GitTone,
  gitMarker,
  indexGitStatus,
  useGitStatus,
} from "./gitStatus";
import { useFsDir } from "./useFsDir";

// A changed file's marker letter, name and icon, in its status-role tone.
const toneStyles = stylex.create({
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
});
const TONES: Record<GitTone, stylex.StyleXStyles> = toneStyles;

// How a row's name and icon are tinted: a changed file (or untracked
// folder) in its change's tone, an ignored path greyed out ("disabled").
type RowTone = GitTone | "disabled";

function rowTone(git: GitStatusIndex, path: string): RowTone | undefined {
  if (git.isIgnored(path)) return "disabled";
  const status = git.fileStatus(path);
  if (status) return gitMarker(status).tone;
  // A folder holding changes takes the same tone as its dot.
  return git.folderTone(path) ?? undefined;
}

// A row's git marker at its end: the change's letter for a file (with its
// name, and whether it's staged, on hover), a dot for a folder holding
// changes so they can be found with it collapsed, in the strongest tone of
// what's inside (red over amber over green).
function gitEndContent(
  git: GitStatusIndex,
  path: string,
  isDir: boolean,
): ReactNode {
  // An untracked folder (or one inside it) gets the letter like a file.
  const status = git.fileStatus(path);
  if (!status) {
    const tone = isDir ? git.folderTone(path) : null;
    if (!tone) return undefined;
    return (
      <StatusDot
        variant={tone}
        label="Contains changes"
        tooltip="Contains changes"
      />
    );
  }
  const marker = gitMarker(status);
  return (
    <Tooltip content={marker.label} hasHoverIndication={false}>
      <Text
        type="code"
        size="xsm"
        aria-label={marker.label}
        xstyle={TONES[marker.tone]}
      >
        {marker.letter}
      </Text>
    </Tooltip>
  );
}

// A row's label: right-click for "Mention in chat", and draggable onto the
// chat composer (`useMentionPicker` reads `MENTION_DRAG_TYPE` on drop) —
// both put `@path` into the message (#24). `rel` is checkout-relative,
// folders ending in "/".
// `tone`: see `rowTone` (ignored paths stay browsable, just greyed out).
function RowLabel({
  text,
  rel,
  tone,
}: {
  text: string;
  rel: string;
  tone?: RowTone;
}) {
  return (
    <ContextMenu
      label={`${text} actions`}
      menuWidth="auto"
      triggerAs="span"
      items={[
        {
          label: "Mention in chat",
          icon: <AtSign size={14} />,
          onClick: () => requestMention(rel),
        },
      ]}
    >
      <HStack
        as="span"
        draggable
        onDragStart={(e: DragEvent) => {
          e.dataTransfer.setData(MENTION_DRAG_TYPE, rel);
          e.dataTransfer.setData("text/plain", mentionToken(rel));
          e.dataTransfer.effectAllowed = "copy";
        }}
      >
        <Text
          maxLines={1}
          color={tone === "disabled" ? "disabled" : undefined}
          xstyle={tone && tone !== "disabled" ? TONES[tone] : undefined}
        >
          {text}
        </Text>
      </HStack>
    </ContextMenu>
  );
}

function relativePath(checkoutPath: string, path: string): string {
  return path.startsWith(checkoutPath)
    ? path
        .slice(checkoutPath.length)
        .replace(/^[/\\]/, "")
        .replace(/\\/g, "/")
    : path;
}

// Placed as an unloaded folder's only child. `TreeList` keeps expansion to
// itself and only renders a row's children while it's expanded, so this
// mounting *is* the folder being opened: it asks for the listing then.
function LoadOnMount({
  path,
  onLoad,
}: {
  path: string;
  onLoad: (path: string) => void;
}) {
  useEffect(() => onLoad(path), [path, onLoad]);
  return (
    <Text type="supporting" color="secondary">
      Loading…
    </Text>
  );
}

function relativeDir(checkoutPath: string, path: string): string {
  const rel = path.startsWith(checkoutPath)
    ? path.slice(checkoutPath.length).replace(/^[/\\]/, "")
    : path;
  const cut = Math.max(rel.lastIndexOf("/"), rel.lastIndexOf("\\"));
  return cut > 0 ? rel.slice(0, cut) : "";
}

function Files({ checkoutPath }: { checkoutPath: string }) {
  const openFile = useAppStore((s) => s.openFile);
  const activePath = useAppStore((s) => s.activePath);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  // Folders opened at least once — their listings stay loaded (and kept
  // fresh by `useFsChangeInvalidator`) while they're collapsed again.
  const [opened, setOpened] = useState<string[]>([]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 150);
    return () => clearTimeout(id);
  }, [query]);

  const onLoad = useCallback(
    (path: string) =>
      setOpened((prev) => (prev.includes(path) ? prev : [...prev, path])),
    [],
  );

  const { data: rootEntries } = useFsDir(checkoutPath);
  const listings = useQueries({
    queries: opened.map((path) => ({
      queryKey: qk.fsDir(checkoutPath, path),
      queryFn: () => api.listDir(checkoutPath, path),
    })),
  });
  const loaded = new Map<string, DirEntryInfo[]>();
  opened.forEach((path, i) => {
    const data = listings[i]?.data;
    if (data) loaded.set(path, data);
  });

  const { data: gitStatus } = useGitStatus(checkoutPath);
  const git = indexGitStatus(gitStatus);

  const search = useQuery({
    queryKey: qk.fileSearch(checkoutPath, debounced),
    queryFn: () => api.searchFiles(checkoutPath, debounced),
    enabled: debounced !== "",
  });

  function fileItem(entry: DirEntryInfo, description?: string) {
    const tone = rowTone(git, entry.path);
    return {
      id: entry.path,
      label: (
        <RowLabel
          text={entry.name}
          rel={relativePath(checkoutPath, entry.path)}
          tone={tone}
        />
      ),
      description,
      startContent: <Icon icon={FileText} size="xsm" color={tone} />,
      endContent: gitEndContent(git, entry.path, false),
      isSelected: entry.path === activePath,
      onClick: () => openFile(entry.path, entry.name),
    } satisfies TreeListItemData;
  }

  function toItem(entry: DirEntryInfo): TreeListItemData {
    if (!entry.isDir) return fileItem(entry);
    const entries = loaded.get(entry.path);
    let children: TreeListItemData[];
    if (!entries) {
      children = [
        {
          id: `${entry.path}\0loading`,
          label: <LoadOnMount path={entry.path} onLoad={onLoad} />,
        },
      ];
    } else if (entries.length === 0) {
      children = [
        {
          id: `${entry.path}\0empty`,
          label: (
            <Text type="supporting" color="secondary">
              Empty
            </Text>
          ),
          isDisabled: true,
        },
      ];
    } else {
      children = entries.map(toItem);
    }
    const tone = rowTone(git, entry.path);
    return {
      id: entry.path,
      label: (
        <RowLabel
          text={entry.name}
          rel={`${relativePath(checkoutPath, entry.path)}/`}
          tone={tone}
        />
      ),
      startContent: <Icon icon={Folder} size="xsm" color={tone} />,
      endContent: gitEndContent(git, entry.path, true),
      children,
    };
  }

  let tree: ReactNode;
  if (debounced) {
    const results = search.data ?? [];
    tree = search.isPending ? null : results.length === 0 ? (
      <Text type="supporting" color="secondary">
        No files match “{debounced}”
      </Text>
    ) : (
      <TreeList
        density="compact"
        variant="noGuides"
        items={results.map((entry) =>
          fileItem(entry, relativeDir(checkoutPath, entry.path) || undefined),
        )}
      />
    );
  } else {
    tree = (
      <TreeList density="compact" items={(rootEntries ?? []).map(toItem)} />
    );
  }

  return (
    <VStack padding={4} gap={2}>
      <TextInput
        label="Search files"
        isLabelHidden
        size="sm"
        value={query}
        onChange={setQuery}
        placeholder="Search files"
        startIcon={Search}
      />
      {tree}
    </VStack>
  );
}

// The side panel's Files tab: the ide template's explorer — a search box
// over a compact `TreeList`. The tree follows whichever checkout the focused
// conversation is pinned to (primary or worktree), not just whichever
// project is globally "open" — see `commands.rs`'s `list_dir` doc comment.
// Search matches paths across the whole checkout (`search_files`), not just
// the folders opened so far. Rows carry their git status (`gitStatus.ts`):
// a tinted letter per changed file, a dot on folders holding changes, and
// ignored paths greyed out.
export default function FileTree() {
  const checkoutPath = useActiveCheckoutPath();
  return (
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0} isScrollable>
          {/* Keyed so a different checkout starts with every folder shut. */}
          {checkoutPath && (
            <Files key={checkoutPath} checkoutPath={checkoutPath} />
          )}
        </LayoutContent>
      }
    />
  );
}
