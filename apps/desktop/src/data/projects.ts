import type { Project, Thread } from "@ai-leash/core/types";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { host } from "../lib/host";
import { LS_KEYS } from "../lib/localStorageKeys";
import { queryClient } from "../lib/queryClient";
import { localStorageJson } from "../store/localStorageJson";
import { qk } from "./keys";

// The host's project list, which it tells this window whenever it changes
// (`bootProjects`): nothing here fetches it.
const LIST = queryOptions<Project[]>({
  queryKey: qk.projects,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

const NO_PROJECTS: Project[] = [];

const listeners = new Set<() => void>();

/** Hears of each change once it can be read here. */
export function listenToProjects(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setProjects(projects: Project[]): void {
  queryClient.setQueryData(qk.projects, projects);
  for (const listener of listeners) listener();
}

/** For code outside React. */
export function getProjects(): Project[] {
  return queryClient.getQueryData<Project[]>(qk.projects) ?? NO_PROJECTS;
}

/** The projects in the user's order. */
export function useProjects(): Project[] {
  return useQuery(LIST).data ?? NO_PROJECTS;
}

export function useProject(rootPath: string | undefined): Project | undefined {
  const { data } = useQuery({
    ...LIST,
    select: (projects) => projects.find((p) => p.rootPath === rootPath),
  });
  return data;
}

export const projectAt = (rootPath: string): Project | undefined =>
  getProjects().find((p) => p.rootPath === rootPath);

const rootIn = (projects: Project[], id: string | undefined): string | null =>
  projects.find((p) => p.id === id)?.rootPath ?? null;

/** The folder of a thread's project, or null for one without a project. */
export const projectRootOf = ({
  projectId,
}: Pick<Thread, "projectId">): string | null =>
  rootIn(getProjects(), projectId);

export function useProjectRootOf(
  thread: Pick<Thread, "projectId"> | undefined,
): string | null {
  const { data } = useQuery({
    ...LIST,
    select: (projects) => rootIn(projects, thread?.projectId),
  });
  return data ?? null;
}

/** The branch that's checked out where a thread runs: its worktree's, or else
 * its project's. */
export function useBranchOf(
  thread: Pick<Thread, "projectId" | "worktreePath" | "branch"> | undefined,
): string | null {
  const { data } = useQuery({
    ...LIST,
    select: (projects) =>
      projects.find((p) => p.id === thread?.projectId)?.branch ?? null,
  });
  const branch = thread?.worktreePath === undefined ? data : thread.branch;
  return branch ?? null;
}

// A project's icon as a `data:` URL, or null while it has none (or hasn't
// loaded). Which file it is comes with the project (`iconPath`, found when it's
// added, and looked for again once per start); the image itself is read once
// per file per run.
export function useProjectIcon(rootPath: string): string | null {
  const { id = "", iconPath = "" } = useProject(rootPath) ?? {};
  const { data } = useQuery({
    queryKey: qk.projectIcon(id, iconPath),
    queryFn: async () => {
      const { dataUrl } = await host.request("projects.icon", {
        projectId: id,
      });
      return dataUrl ?? null;
    },
    enabled: iconPath !== "",
    staleTime: Number.POSITIVE_INFINITY,
  });
  return data ?? null;
}

/** Follows the project list for as long as the page is there. Resolves once
 * the list is. */
export async function bootProjects(): Promise<void> {
  // What can't be handed over is tried again next time.
  await importOldProjects().catch(console.error);
  await new Promise<void>((resolve) => {
    host.subscribe(
      "projects",
      {},
      {
        onState: ({ projects }) => {
          setProjects(projects);
          resolve();
        },
        onEvents: (events) => {
          for (const event of events) {
            if (event.type === "changed") setProjects(event.projects);
          }
        },
        // The window is still good for the rest.
        onError: (error) => {
          console.error(error);
          resolve();
        },
      },
    );
  });
}

// Up to 0.2 each window kept the list itself.
async function importOldProjects(): Promise<void> {
  const old = localStorageJson.read<unknown>(LS_KEYS.oldRecentProjects, []);
  if (Array.isArray(old) && old.length > 0) {
    const rootPaths = old.map(({ path }: { path: string }) => path);
    await host.request("projects.import", { rootPaths });
  }
  localStorage.removeItem(LS_KEYS.oldRecentProjects);
}

/** Adds a folder as a project, unless it is one. */
export async function addProject(rootPath: string): Promise<Project> {
  const { project } = await host.request("projects.add", { rootPath });
  return project;
}

/** Makes a project the one opened last. The list has it by then, even if it's
 * new. */
export async function openProject(projectId: string): Promise<void> {
  await host.request("projects.open", { projectId });
}

/** Takes a project out of AI Leash, with its board and threads. */
export async function removeProject(projectId: string): Promise<void> {
  await host.request("projects.remove", { projectId });
}
