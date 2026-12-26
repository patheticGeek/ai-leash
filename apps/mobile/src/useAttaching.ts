import { fileSource, useUploads } from "@ai-leash/client/compose";
import type { ComposerOptions, DraftOf } from "@ai-leash/core/types";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { HostLink } from "./link/hostLink";
import { pickFiles } from "./pickFiles";

/** Files of the phone's for the message in one of a computer's boxes. */
export function useAttaching({
  link,
  computer: { host, drafts },
  of,
  options,
  onError,
  closeSheet,
}: {
  link: HostLink;
  computer: ComputerHost;
  of: DraftOf;
  /** Who they're for. */
  options: ComposerOptions | null;
  onError: (message: string) => void;
  /** The one they're picked from. */
  closeSheet: () => void;
}) {
  const { uploads, attach, cancel } = useUploads(host, {
    onAttached: (attachment) =>
      drafts.change(of, (d) => ({
        ...d,
        attachments: [...d.attachments, attachment],
      })),
    onError,
  });

  async function pick(accept?: string) {
    const picking = pickFiles({ accept });
    closeSheet();
    const files = await picking;
    const refused = options?.refusesImages
      ? files.filter((f) => f.type.startsWith("image/"))
      : [];
    if (refused.length > 0) {
      onError(`${options?.agent.name} doesn't accept images.`);
    }
    attach(files.filter((f) => !refused.includes(f)).map(fileSource));
  }

  async function takePhoto() {
    const taking = link.takePhoto();
    closeSheet();
    try {
      const photo = await taking;
      if (photo) attach([fileSource(photo)]);
    } catch (e) {
      onError(`Couldn't take a photo: ${explain(e)}`);
    }
  }

  return {
    uploads,
    onCancelUpload: cancel,
    onRemoveAttachment: (id: string) => {
      drafts.change(of, (d) => ({
        ...d,
        attachments: d.attachments.filter((a) => a.id !== id),
      }));
      // The computer clears away what's left there by itself.
      host.request("uploads.discard", { id }).catch(() => {});
    },
    onTakePhoto: () => void takePhoto(),
    onPickPhotos: () => void pick("image/*"),
    onPickFiles: () => void pick(),
  };
}
