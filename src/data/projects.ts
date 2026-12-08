import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api, type ProjectSummary } from "../lib/tauriApi";
import { qk } from "./keys";

// When each project was last opened, by root (`projects.last_opened_at`,
// stamped by `set_project_root`) — what picks the sidebar's directly shown
// projects (`lib/sidebarProjects.ts`). Refetched after every open
// (`invalidateProjects`, called by `conversationSlice.ts` right after
// `api.setProjectRoot`).
export function useProjectLastOpened(): Map<string, number> {
  const { data } = useQuery({
    queryKey: qk.projects,
    queryFn: api.listProjects,
    select: byRoot,
  });
  return data ?? EMPTY;
}

const EMPTY = new Map<string, number>();

// Module-level so React Query keeps the selected map between renders.
function byRoot(rows: ProjectSummary[]): Map<string, number> {
  return new Map(rows.map((p) => [p.rootPath, p.lastOpenedAt ?? p.updatedAt]));
}

export function invalidateProjects(): void {
  void queryClient.invalidateQueries({ queryKey: qk.projects });
}
