import type { ProjectSummary } from "@ai-leash/core/types";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";
import { useThreadsLoaded } from "./threads";

// When each project was last opened, by root (`projects.last_opened_at`,
// stamped by `set_project_root`) — what picks the nav panel's directly shown
// projects (`splitNavPanelProjects`). Refetched after every open
// (`invalidateProjects`, called by `threadSlice.ts` right after
// `api.setProjectRoot`).
export function useProjectLastOpened(): Map<string, number> {
  const { data } = useQuery({
    queryKey: qk.projects,
    queryFn: host.threads.listProjects,
    select: byRoot,
  });
  return data ?? EMPTY;
}

const EMPTY = new Map<string, number>();

// Module-level so React Query keeps the selected map between renders.
function byRoot(rows: ProjectSummary[]): Map<string, number> {
  return new Map(rows.map((p) => [p.rootPath, p.lastOpenedAt ?? p.updatedAt]));
}

// A project's icon as a `data:` URL, or null while it has none (or hasn't
// loaded). Which file it is comes from the project list (`iconPath`, found
// by `project_icon.rs` when the project is added, and looked for again once
// per start); the image itself is read once per file per run.
export function useProjectIcon(root: string): string | null {
  const { data: iconPath } = useQuery({
    queryKey: qk.projects,
    queryFn: host.threads.listProjects,
    select: (rows) => rows.find((p) => p.rootPath === root)?.iconPath ?? null,
  });
  const { data } = useQuery({
    queryKey: qk.projectIcon(root, iconPath ?? ""),
    queryFn: () => api.projectIcon(root),
    enabled: !!iconPath,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return iconPath ? (data ?? null) : null;
}

export function invalidateProjects(): void {
  void queryClient.invalidateQueries({ queryKey: qk.projects });
}

// Refetches the project list when the backend's once-per-start icon check
// (`project_icon::refresh_all`) found a project's icon changed
// (`projects://changed`). Mounted once, in `GlobalSubscriptions`.
export function useProjectsListener() {
  useTauriEvent("projects://changed", invalidateProjects);
}

// Tells the backend what the nav panel lists: phones list the same, and only
// the window knows the order and the names. Not before the threads are here,
// which add projects of their own.
export function useTellNavProjects(
  projects: readonly { path: string; name: string }[],
): void {
  const isLoaded = useThreadsLoaded();
  const told = isLoaded ? JSON.stringify(projects) : null;
  useEffect(() => {
    if (told) void api.setNavProjects(JSON.parse(told));
  }, [told]);
}
