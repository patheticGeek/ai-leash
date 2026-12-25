import type { Project } from "@ai-leash/core/types";
import type { NavListProject } from "@ai-leash/core/workspace";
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

function setProjects(projects: Project[]): void {
  queryClient.setQueryData(qk.projects, projects);
}

/** For code outside React. */
export function getProjects(): Project[] {
  return queryClient.getQueryData<Project[]>(qk.projects) ?? NO_PROJECTS;
}

// Each `select` is module-level so React Query keeps what it made.
const folders = (projects: Project[]): NavListProject[] =>
  projects.map(({ rootPath, name }) => ({ path: rootPath, name }));
const lastOpened = (projects: Project[]) =>
  new Map(projects.map((p) => [p.rootPath, p.lastOpenedAt]));

const NO_FOLDERS: NavListProject[] = [];
const NEVER_OPENED = new Map<string, number>();

/** The projects in the user's order, by folder, as the views take them. */
export function useProjectFolders(): NavListProject[] {
  return useQuery({ ...LIST, select: folders }).data ?? NO_FOLDERS;
}

/** When each was last opened, by folder: which ones the nav panel shows
 * directly (`splitNavPanelProjects`). */
export function useProjectLastOpened(): Map<string, number> {
  return useQuery({ ...LIST, select: lastOpened }).data ?? NEVER_OPENED;
}

export function useProject(rootPath: string | undefined): Project | undefined {
  const { data } = useQuery({
    ...LIST,
    select: (projects) => projects.find((p) => p.rootPath === rootPath),
  });
  return data;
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
    const rootPaths = old.map(({ path }: NavListProject) => path);
    await host.request("projects.import", { rootPaths });
  }
  localStorage.removeItem(LS_KEYS.oldRecentProjects);
}

/** Adds a folder as a project, unless it is one. Returns its id. */
export async function addProject(rootPath: string): Promise<string> {
  const { project } = await host.request("projects.add", { rootPath });
  return project.id;
}

/** Makes a folder's project the one opened last. Returns its id. */
export async function openProject(rootPath: string): Promise<string> {
  const known = getProjects().find((p) => p.rootPath === rootPath);
  const projectId = known?.id ?? (await addProject(rootPath));
  await host.request("projects.open", { projectId });
  return projectId;
}

/** Takes a folder's project out of AI Leash, with its board and threads. */
export async function removeProject(rootPath: string): Promise<void> {
  const project = getProjects().find((p) => p.rootPath === rootPath);
  if (project) await host.request("projects.remove", { projectId: project.id });
}
