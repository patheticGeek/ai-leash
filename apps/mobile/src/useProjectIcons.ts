import { supports } from "@ai-leash/core/remote";
import type { Project } from "@ai-leash/core/types";
import { useEffect, useSyncExternalStore } from "react";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";

/** The pictures that were read, by computer, project and path, for as long as the
 * app runs. Null: there's none to show, or it's on its way. */
let pictures: ReadonlyMap<string, string | null> = new Map();

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Undefined: forgotten, so it's asked for again. */
function keep(key: string, picture: string | null | undefined) {
  const next = new Map(pictures);
  if (picture === undefined) next.delete(key);
  else next.set(key, picture);
  pictures = next;
  for (const listener of listeners) listener();
}

const keyOf = (computerId: string, projectId: string, path: string) =>
  JSON.stringify([computerId, projectId, path]);

/** Each project's own picture, by its id, of those whose folder has one: read
 * once. The others have a folder icon. */
export function useProjectIcons(
  { host }: ComputerHost,
  current: ComputerLink,
  projects: readonly Pick<Project, "id" | "iconPath">[],
): Record<string, string> {
  const computerId = current.id;
  const canAsk =
    current.phase === "connected" && supports(current, "projects.icon");
  const wanted = JSON.stringify(
    canAsk
      ? projects.flatMap(({ id, iconPath }) =>
          iconPath ? [[id, iconPath]] : [],
        )
      : [],
  );
  const read = useSyncExternalStore(subscribe, () => pictures);

  useEffect(() => {
    for (const [projectId, path] of JSON.parse(wanted) as [string, string][]) {
      const key = keyOf(computerId, projectId, path);
      if (pictures.has(key)) continue;
      keep(key, null);
      host.request("projects.icon", { projectId }).then(
        ({ dataUrl }) => keep(key, dataUrl ?? null),
        // Asked for again with the next connection.
        () => keep(key, undefined),
      );
    }
  }, [host, computerId, wanted]);

  return Object.fromEntries(
    projects.flatMap(({ id, iconPath }) => {
      const url = iconPath && read.get(keyOf(computerId, id, iconPath));
      return url ? [[id, url]] : [];
    }),
  );
}
