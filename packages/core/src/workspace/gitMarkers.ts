import type { ChangedFile, FileChange } from "../types/index.ts";

// How a row shows its change: a letter in a status-role tone (see
// `docs/design-guide.md`, Colour).
export type GitTone = "success" | "warning" | "error";

export interface GitMarker {
  letter: string;
  label: string;
  tone: GitTone;
}

const MARKERS: Record<FileChange, Omit<GitMarker, "label"> & { name: string }> =
  {
    modified: { letter: "M", name: "Modified", tone: "warning" },
    added: { letter: "A", name: "Added", tone: "success" },
    untracked: { letter: "U", name: "Untracked", tone: "success" },
    deleted: { letter: "D", name: "Deleted", tone: "error" },
    renamed: { letter: "R", name: "Renamed", tone: "success" },
    conflicted: { letter: "C", name: "Conflicted", tone: "error" },
    // A newer host's.
    unknown: { letter: "?", name: "Changed", tone: "warning" },
  };

// Which tone wins when a folder holds several kinds of change.
const TONE_RANK: Record<GitTone, number> = { success: 0, warning: 1, error: 2 };

export function gitMarker(change: FileChange, isStaged = false): GitMarker {
  const { letter, name, tone } = MARKERS[change];
  const isSaid = isStaged && change !== "added" && change !== "renamed";
  return { letter, tone, label: isSaid ? `${name} (staged)` : name };
}

function parentOf(path: string): string | null {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : null;
}

export interface GitStatusIndex {
  // The path's own change, or the untracked folder it is (or sits in).
  marker(path: string): GitMarker | null;
  // The strongest tone of the changes a folder holds, however deep (error
  // over warning over success), or null when it holds none: its dot in a
  // collapsed tree.
  folderTone(path: string): GitTone | null;
  // Ignored itself or inside an ignored folder.
  isIgnored(path: string): boolean;
}

// How a file or folder is tinted: a change in its tone, what's ignored greyed
// out ("disabled"). A folder that holds changes takes the strongest one's: it
// has no marker, its tinted name and icon say so.
export function gitTone(
  git: GitStatusIndex,
  path: string,
): GitTone | "disabled" | undefined {
  if (git.isIgnored(path)) return "disabled";
  return git.marker(path)?.tone ?? git.folderTone(path) ?? undefined;
}

// What git says of a checkout's files, to look up by their path in it.
export function indexGitStatus(files: readonly ChangedFile[]): GitStatusIndex {
  const byPath = new Map<string, GitMarker>();
  const untrackedDirs = new Map<string, GitMarker>();
  const ignored = new Set<string>();
  const ignoredDirs = new Set<string>();
  const folderTones = new Map<string, GitTone>();
  // Raise a folder's tone to `tone` if that's stronger; false when it
  // already was at least that strong (so its parents are too).
  const raise = (dir: string, tone: GitTone): boolean => {
    const had = folderTones.get(dir);
    if (had && TONE_RANK[had] >= TONE_RANK[tone]) return false;
    folderTones.set(dir, tone);
    return true;
  };
  for (const { path, change, isDir, isIgnored, isStaged } of files) {
    if (isIgnored) (isDir ? ignoredDirs : ignored).add(path);
    if (!change) continue;
    const marker = gitMarker(change, isStaged);
    (isDir ? untrackedDirs : byPath).set(path, marker);
    if (isDir) raise(path, marker.tone);
    for (let dir = parentOf(path); dir; dir = parentOf(dir)) {
      if (!raise(dir, marker.tone)) break;
    }
  }
  return {
    marker(path) {
      const own = byPath.get(path);
      if (own) return own;
      if (untrackedDirs.size === 0) return null;
      for (let dir: string | null = path; dir; dir = parentOf(dir)) {
        const found = untrackedDirs.get(dir);
        if (found) return found;
      }
      return null;
    },
    folderTone: (path) => folderTones.get(path) ?? null,
    isIgnored(path) {
      if (ignored.has(path)) return true;
      for (let dir: string | null = path; dir; dir = parentOf(dir)) {
        if (ignoredDirs.has(dir)) return true;
      }
      return false;
    },
  };
}
