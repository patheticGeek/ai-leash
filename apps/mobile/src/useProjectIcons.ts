import { isSvgFile, mediaTypeFor } from "@ai-leash/core/workspace";
import { useEffect, useState } from "react";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { whyNoFiles } from "./useFiles";

/** The pictures that were read, by computer, project and path, for as long as the
 * app runs. Null: there's none to show, or it's on its way. */
const pictures = new Map<string, string | null>();

const NONE: { id: string; path: string }[] = [];

/** Each project's own picture, by its id, of those whose folder has one: read
 * once, as any file of its. The others have a folder icon. */
export function useProjectIcons(
  { api }: ThreadHost,
  current: ComputerLink,
): Record<string, string> {
  const { id: computerId, phase, features, projects } = current;
  const [, setRead] = useState(0);
  const canAsk =
    phase === "connected" && features !== null && !whyNoFiles(current);
  const own = canAsk
    ? projects.flatMap(({ id, iconPath }) =>
        iconPath ? { id, path: iconPath } : [],
      )
    : NONE;
  const keyOf = (id: string, path: string) =>
    JSON.stringify([computerId, id, path]);
  const wanted = JSON.stringify(own);

  useEffect(() => {
    let isGone = false;
    for (const { id, path } of JSON.parse(wanted) as typeof own) {
      const key = JSON.stringify([computerId, id, path]);
      const mime = isSvgFile(path) ? "image/svg+xml" : mediaTypeFor(path)?.mime;
      if (!mime || pictures.has(key)) continue;
      pictures.set(key, null);
      const main = { threadId: null, projectRoot: id, checkoutPath: null };
      api.files.readBytes(main, path).then(
        (bytes) => {
          const blob = new Blob([bytes as BlobPart], { type: mime });
          pictures.set(key, URL.createObjectURL(blob));
          if (!isGone) setRead((n) => n + 1);
        },
        // Asked for again with the next connection.
        () => pictures.delete(key),
      );
    }
    return () => {
      isGone = true;
    };
  }, [api, computerId, wanted]);

  return Object.fromEntries(
    projects.flatMap(({ id, iconPath }) => {
      const url = iconPath && pictures.get(keyOf(id, iconPath));
      return url ? [[id, url]] : [];
    }),
  );
}
