import { fileSource, useUploads } from "@ai-leash/client/compose";
import type { ComposeApi } from "@ai-leash/core/host";
import type { ComposeOptions } from "@ai-leash/core/remote";
import { changeDraft } from "./drafts";
import { messageOf } from "./errors";
import type { HostLink } from "./link/hostLink";
import { pickFiles } from "./pickFiles";

/** Files of the phone's for the message in a draft. */
export function useAttaching({
  link,
  compose,
  draftKey,
  options,
  onError,
  closeSheet,
}: {
  link: HostLink;
  compose: ComposeApi;
  draftKey: string;
  // Who they're for.
  options: ComposeOptions | null;
  onError: (message: string) => void;
  // The one they're picked from.
  closeSheet: () => void;
}) {
  const { uploads, attach, cancel } = useUploads(compose, {
    onAttached: (attachment) =>
      changeDraft(draftKey, (d) => ({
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
      onError(`Couldn't take a photo: ${messageOf(e)}`);
    }
  }

  return {
    uploads,
    onCancelUpload: cancel,
    onRemoveAttachment: (id: string) => {
      changeDraft(draftKey, (d) => ({
        ...d,
        attachments: d.attachments.filter((a) => a.id !== id),
      }));
      // The computer clears away what's left there by itself.
      compose.discardAttachment(id).catch(() => {});
    },
    onTakePhoto: () => {
      takePhoto();
    },
    onPickPhotos: () => {
      pick("image/*");
    },
    onPickFiles: () => {
      pick();
    },
  };
}
