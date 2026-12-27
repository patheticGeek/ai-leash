import { readAttachmentBytes } from "@ai-leash/client/files";
import type { Attachment } from "@ai-leash/core/types";
import { useEffect, useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";

/** A thread's attached images, read from its computer as they're shown. They
 * stay in memory for as long as the thread is open. */
function createImages(host: ComputerHost["host"]) {
  const urls = new Set<string>();
  let isClosed = false;
  return {
    async load({ id, mime }: Attachment): Promise<string> {
      const bytes = await readAttachmentBytes(host, id).catch((e) => {
        throw new Error(explain(e));
      });
      const url = URL.createObjectURL(
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }),
      );
      // Nobody is left to show it.
      if (isClosed) URL.revokeObjectURL(url);
      else urls.add(url);
      return url;
    },
    open() {
      isClosed = false;
    },
    close() {
      isClosed = true;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

/** What gets the images of the thread that's open. Undefined from a computer
 * that can't send them. */
export function useImages({ host }: ComputerHost, isOn: boolean) {
  const [images] = useState(() => createImages(host));
  useEffect(() => {
    images.open();
    return images.close;
  }, [images]);
  return isOn ? images.load : undefined;
}
