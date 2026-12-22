// Which projects the expanded nav panel lists directly and which sit behind
// "More projects" — see `NavPanel.tsx` and docs/features/project-board.md's
// "In the nav panel".
//
// The visible set is the `MAX_VISIBLE_PROJECTS` most recently opened
// projects (`projects.last_opened_at`, bumped by `set_project_root` every
// time a project is opened — a thread, its board or a new thread in it), with
// the open project always among them. Opening one from "More projects"
// therefore promotes it and drops the least recent one.
//
// Ordering is kept stable on purpose: the visible rows stay in the nav panel's
// usual project order (the order they were added), so switching between
// projects already shown never reshuffles them — only a promotion changes
// the set. "More projects" lists the rest most recent first, for finding.

export const MAX_VISIBLE_PROJECTS = 5;

export interface NavPanelProjectSplit<P> {
  visible: P[];
  more: P[];
}

export function splitNavPanelProjects<P extends { path: string }>(
  projects: P[],
  // A project's last use (ms or s — only compared); 0 when never recorded.
  recency: (path: string) => number,
  activeRoot: string | null,
  max: number = MAX_VISIBLE_PROJECTS,
): NavPanelProjectSplit<P> {
  // One entry per folder, whatever the callers merged together.
  const seen = new Set<string>();
  const unique = projects.filter((p) => {
    if (seen.has(p.path)) return false;
    seen.add(p.path);
    return true;
  });
  // `sort` is stable, so equal recency keeps the usual order.
  const ranked = [...unique].sort((a, b) => {
    if (a.path === activeRoot) return -1;
    if (b.path === activeRoot) return 1;
    return recency(b.path) - recency(a.path);
  });
  const shown = new Set(ranked.slice(0, Math.max(0, max)).map((p) => p.path));
  return {
    visible: unique.filter((p) => shown.has(p.path)),
    more: ranked.filter((p) => !shown.has(p.path)),
  };
}
