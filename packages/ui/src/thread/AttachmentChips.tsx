import { formatBytes } from "@ai-leash/core/text";
import type { Attachment } from "@ai-leash/core/types";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { Lightbox } from "@astryxdesign/core/Lightbox";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Thumbnail } from "@astryxdesign/core/Thumbnail";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ExternalLink,
  File,
  FileText,
  FileWarning,
  FolderOpen,
  ImageIcon,
  Maximize2,
  X,
} from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type UiHost, useUiHost } from "../host";
import {
  ChipOption,
  type ChipOptionProps,
  type ChipRow,
  ChipRows,
  type RowAction,
} from "../primitives";
import { attachmentWarning } from "./attachmentWarning";

const styles = stylex.create({
  row: { marginBlockStart: spacingVars["--spacing-2"] },
  // A definite height on the thumbnail's root, the same as its fixed 64px
  // width (4rem; Astryx has no size token for it). Without one, its square
  // image box (`aspect-ratio: 1` around a `height: 100%` <img>) makes
  // WebKitGTK spend ~700ms on every full-document style/layout pass in a
  // long transcript (measured: a root custom-property change, or the
  // Lightbox's `showModal()`, 970ms with the thumbnail vs 240ms with this) —
  // which is what made opening the image viewer take seconds.
  thumbnail: { height: `calc(2 * ${spacingVars["--spacing-8"]})` },
  // The viewer's media box: the dialog stays full-window (so its `::backdrop`
  // dims everything and a click beside the image closes it) and is padded in
  // to at most max(70vw, min(92vw, 720px)) by max(90vh, min(96vh, 560px)),
  // the caption band included. The image already fits inside without
  // upscaling (`max-width/height: 100%`, `object-fit: contain`). The 720/560
  // floors have no Astryx size token.
  viewer: {
    paddingInline: "max(0px, calc((100vw - max(70vw, min(92vw, 720px))) / 2))",
    paddingBlock:
      "max(0px, calc((100dvh - max(90dvh, min(96dvh, 560px))) / 2))",
  },
});

// A thumbnail still being copied in (the composer's drawer).
export function PendingThumbnail({ label }: { label: string }) {
  return <Thumbnail label={label} isLoading xstyle={styles.thumbnail} />;
}

// Images, by attachment: an image's URL is its stored copy's (the host's
// `assetUrl`), so the webview loads, decodes and caches it natively and the
// thumbnail and the viewer share one URL. It's used from the first render (the
// image paints as soon as a frame does, instead of after a JS round trip
// queued behind the transcript rendering); a decode in the background
// (`img.decode()`) is how a failed read is noticed, since `Thumbnail` has no
// error callback. Where the copy is on another computer (the phone), there's no
// such URL: `LoadImage` gets one. A store (`useSyncExternalStore`) so a change
// reaches every chip and the viewer.
type ImageState =
  // With a `url` it's shown already: the decode check hasn't come back yet.
  | { status: "loading"; url?: string }
  | { status: "ready"; url: string }
  | { status: "error"; error: string };

type AssetUrl = NonNullable<UiHost["assetUrl"]>;

/** A URL the page can show an attached image from, got from wherever it is.
 * One function for as long as what it gave stays good. */
export type LoadImage = (attachment: Attachment) => Promise<string>;

// Where the images come from: one of the two.
type ImageSource =
  | { assetUrl: AssetUrl; load?: undefined }
  | { load: LoadImage; assetUrl?: undefined };

// Each source's own, gone with it.
const stores = new WeakMap<object, Map<string, ImageState>>();
const checked = new WeakSet<ImageState>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const l of listeners) l();
}

function storeOf({ assetUrl, load }: ImageSource) {
  const key = load ?? assetUrl;
  let images = stores.get(key);
  if (!images) {
    images = new Map();
    stores.set(key, images);
  }
  return images;
}

// The image's state, created on first ask without notifying anyone (it's
// what every reader would compute anyway), so it can back a snapshot.
function imageState(attachment: Attachment, source: ImageSource): ImageState {
  const images = storeOf(source);
  let state = images.get(attachment.id);
  if (!state) {
    state = attachment.path
      ? { status: "loading", url: source.assetUrl?.(attachment.path) }
      : { status: "error", error: "No stored copy of this image." };
    images.set(attachment.id, state);
  }
  return state;
}

function checkImage(attachment: Attachment, source: ImageSource) {
  const images = storeOf(source);
  let state = imageState(attachment, source);
  // One that didn't arrive is asked for again when it's next shown.
  if (state.status === "error" && source.load && attachment.path) {
    state = { status: "loading" };
    images.set(attachment.id, state);
    notify();
  }
  if (state.status !== "loading" || checked.has(state)) return;
  checked.add(state);
  const decode = async (url: string) => {
    const probe = new Image();
    probe.src = url;
    await probe.decode().catch(() => {
      throw new Error("Its stored copy couldn't be read.");
    });
    return url;
  };
  const loaded = source.load
    ? source.load(attachment).then(decode)
    : decode(state.url ?? "");
  loaded.then(
    (url) => {
      images.set(attachment.id, { status: "ready", url });
      notify();
    },
    (e) => {
      const error = e instanceof Error ? e.message : String(e);
      images.set(attachment.id, { status: "error", error });
      notify();
    },
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useImage(attachment: Attachment, source: ImageSource): ImageState {
  useEffect(() => checkImage(attachment, source), [attachment, source]);
  return useSyncExternalStore(subscribe, () => imageState(attachment, source));
}

// Every image's state, for the viewer: re-read whenever any image's
// changes (`version` is the store's snapshot, a stable number).
function useImages(
  list: readonly Attachment[],
  source: ImageSource,
): ImageState[] {
  useSyncExternalStore(subscribe, () => version);
  return list.map((attachment) => imageState(attachment, source));
}

// A blank image for the viewer to show for one that failed; its caption
// says why.
const BLANK_IMAGE =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

// What a chip's tooltip says beyond its name: the original path, size, and
// anything changed on the way in. No path where that's another computer's.
function details(a: Attachment, hasPath = true) {
  const size =
    a.kind === "image" && a.width && a.height
      ? `${formatBytes(a.size)} · ${a.width}×${a.height}`
      : formatBytes(a.size);
  const warning = attachmentWarning(a);
  return (
    <VStack gap={0}>
      <Text>{a.name}</Text>
      {hasPath && <Text maxLines={3}>{a.originalPath ?? "Pasted"}</Text>}
      <Text>{size}</Text>
      {warning && <Text>{warning}</Text>}
    </VStack>
  );
}

function ImageChip({
  attachment,
  source,
  onOpen,
  onRemove,
  option,
}: {
  attachment: Attachment;
  source: ImageSource;
  onOpen: () => void;
  onRemove?: () => void;
  // Set when it's a row of the composer drawer's list (`ChipRows`).
  option?: ChipOptionProps;
}) {
  const image = useImage(attachment, source);
  // A path on another computer isn't much to go by.
  const hasPath = source.load === undefined;
  const thumbnail = (
    <Thumbnail
      src={image.status === "error" ? undefined : image.url}
      isLoading={image.status === "loading"}
      alt={attachment.name}
      label={attachment.name}
      onClick={onOpen}
      onRemove={onRemove}
      xstyle={styles.thumbnail}
    />
  );
  return (
    <Tooltip
      content={
        image.status === "error" ? (
          <VStack gap={0}>
            {details(attachment, hasPath)}
            <Text>Couldn't load it: {image.error}</Text>
          </VStack>
        ) : (
          details(attachment, hasPath)
        )
      }
      delay={400}
    >
      {option ? <ChipOption {...option}>{thumbnail}</ChipOption> : thumbnail}
    </Tooltip>
  );
}

// A non-image file, or an image that isn't here to show: its name and size;
// clicking offers to open it or show it in the file manager.
function FileChip({
  attachment,
  onOpen,
  onRemove,
  option,
}: {
  attachment: Attachment;
  onOpen?: (isReveal: boolean) => void;
  onRemove?: () => void;
  option?: ChipOptionProps;
}) {
  const { assetUrl } = useUiHost();
  const warning = attachmentWarning(attachment);
  const icon = warning ? (
    <FileWarning size={12} />
  ) : attachment.kind === "image" ? (
    <ImageIcon size={12} />
  ) : attachment.kind === "text" ? (
    <FileText size={12} />
  ) : (
    <File size={12} />
  );
  // Whether the menu was open when the current press began (see below).
  const wasOpenAtPress = useRef(false);
  const token = {
    size: "sm",
    color: warning ? "yellow" : "default",
    label: `${attachment.name} · ${formatBytes(attachment.size)}`,
    icon,
    description: `Attached file ${attachment.name}`,
    onRemove,
  } as const;
  const inTooltip = (chip: ReactNode) => (
    <Tooltip content={details(attachment, assetUrl !== null)} delay={400}>
      {option ? <ChipOption {...option}>{chip}</ChipOption> : chip}
    </Tooltip>
  );
  if (!onOpen) return inTooltip(<Token {...token} />);
  return inTooltip(
    <DropdownMenu
      placement="above"
      hasChevron={false}
      menuWidth="max-content"
      items={[
        {
          label: "Open",
          icon: <ExternalLink size={14} />,
          onClick: () => onOpen(false),
        },
        {
          label: "Show in folder",
          icon: <FolderOpen size={14} />,
          onClick: () => onOpen(true),
        },
      ]}
      // The menu would open on press and keep the release from light-
      // dismissing it by making the trigger its `popovertarget` for the
      // press. That only works on a <button>, and a Token's root is a
      // <span> (its real button is invisible inside), so the release
      // closed the menu it had just opened. Instead the chip opens it
      // after its click has been fully handled (a task later), when no
      // engine's light dismiss is still to run. A press on the chip of
      // an open menu has already light-dismissed it, so that click
      // doesn't reopen it.
      renderTrigger={({
        onClick,
        onPointerDown: _pressOpen,
        onClickCapture: _pressHold,
        ...props
      }) => (
        <Token
          {...props}
          {...token}
          onPointerDown={() => {
            wasOpenAtPress.current = props["aria-expanded"];
          }}
          onClick={(e) => {
            if (wasOpenAtPress.current) {
              wasOpenAtPress.current = false;
              return;
            }
            const click = e as MouseEvent<HTMLElement>;
            window.setTimeout(() => onClick(click), 0);
          }}
        />
      )}
    />,
  );
}

// The files attached to a message (#73) — in the composer before it's sent
// (`onRemove` set: each chip has a remove button) and under the sent user
// message. Images are thumbnails that open in a lightbox (a gallery of this
// message's images); other files are tokens that open or reveal the file. In
// the composer's drawer they're one list (`ChipRows`): Enter opens an image or
// a file's menu, Delete removes.
export default function AttachmentChips({
  attachments,
  onOpenFile,
  onRemove,
  loadImage,
  onViewImages,
  isInDrawer = false,
  onFocusLost,
  children,
}: {
  attachments: readonly Attachment[];
  // Opens a file that isn't an image, or shows it in its folder
  // (`isReveal`); without it those chips have no menu.
  onOpenFile?: (id: string, isReveal: boolean) => void;
  onRemove?: (id: string) => void;
  // Gets an image that isn't a file of this computer's.
  loadImage?: LoadImage;
  // Shows the images in a viewer of the caller's (`AttachmentViewer`), which
  // lasts when this message is scrolled away.
  onViewImages?: (images: Attachment[], index: number) => void;
  // In the composer's drawer.
  isInDrawer?: boolean;
  // In the drawer: the last chip was removed with focus on it.
  onFocusLost?: () => void;
  // What follows the chips (a `PendingThumbnail`).
  children?: ReactNode;
}) {
  const source = useImageSource(loadImage);
  const isShown = (a: Attachment) => a.kind === "image" && source !== null;
  const imageAttachments = attachments.filter(isShown);
  const [viewing, setViewing] = useState<number | null>(null);
  const view = (a: Attachment) => {
    const index = imageAttachments.indexOf(a);
    if (onViewImages) onViewImages(imageAttachments, index);
    else setViewing(index);
  };
  const chip = (a: Attachment, option?: ChipOptionProps) => {
    const common = {
      attachment: a,
      onRemove: onRemove && (() => onRemove(a.id)),
      option,
    };
    return a.kind === "image" && source ? (
      <ImageChip
        key={a.id}
        {...common}
        source={source}
        onOpen={() => view(a)}
      />
    ) : (
      <FileChip
        key={a.id}
        {...common}
        onOpen={onOpenFile && ((isReveal) => onOpenFile(a.id, isReveal))}
      />
    );
  };
  const lightbox = viewing !== null && source && (
    <ImageViewer
      images={imageAttachments}
      source={source}
      index={viewing}
      onIndexChange={setViewing}
      onClose={() => setViewing(null)}
    />
  );
  if (!isInDrawer) {
    return (
      <HStack gap={1} wrap="wrap" xstyle={styles.row}>
        {attachments.map((a) => chip(a))}
        {children}
        {lightbox}
      </HStack>
    );
  }

  const actionsOf = (a: Attachment): RowAction[] => {
    const actions: RowAction[] = [];
    if (isShown(a)) {
      actions.push({
        id: "view",
        label: "View",
        icon: Maximize2,
        onSelect: () => view(a),
      });
    } else if (onOpenFile) {
      actions.push(
        {
          id: "open",
          label: "Open",
          icon: ExternalLink,
          onSelect: () => onOpenFile(a.id, false),
        },
        {
          id: "reveal",
          label: "Show in folder",
          icon: FolderOpen,
          onSelect: () => onOpenFile(a.id, true),
        },
      );
    }
    if (onRemove) {
      actions.push({
        id: "remove",
        label: "Remove",
        icon: X,
        shortcut: "Delete",
        isSeparated: true,
        onSelect: () => onRemove(a.id),
      });
    }
    return actions;
  };
  const rows: ChipRow[] = attachments.map((a) => ({
    id: a.id,
    label: a.name,
    actions: actionsOf(a),
    onActivate: isShown(a) ? () => view(a) : undefined,
    render: (option) => chip(a, option),
  }));
  return (
    <>
      {rows.length > 0 ? (
        <ChipRows
          label="Attached files"
          menuLabel="Attachment options"
          rows={rows}
          onFocusLost={onFocusLost}
        >
          {children}
        </ChipRows>
      ) : (
        children
      )}
      {lightbox}
    </>
  );
}

// Where this app's images come from, if they can be shown at all. The same
// object from one render to the next, as their states are kept by it.
function useImageSource(loadImage: LoadImage | undefined): ImageSource | null {
  const { assetUrl } = useUiHost();
  return useMemo(
    () => (loadImage ? { load: loadImage } : assetUrl ? { assetUrl } : null),
    [loadImage, assetUrl],
  );
}

// The viewer of `onViewImages`, for images got by `loadImage`.
export function AttachmentViewer({
  loadImage,
  ...props
}: {
  loadImage: LoadImage;
  images: readonly Attachment[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const source = useImageSource(loadImage);
  return source && <ImageViewer {...props} source={source} />;
}

// The message's images in a lightbox, open on `index` straight away: each
// shows as soon as the webview has it (usually already, from its
// thumbnail), with "Loading…" in its caption until it's decoded, or why it
// couldn't be read.
function ImageViewer({
  images: list,
  source,
  index,
  onIndexChange,
  onClose,
}: {
  images: readonly Attachment[];
  source: ImageSource;
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const states = useImages(list, source);
  return (
    <Lightbox
      isOpen
      onOpenChange={(open) => !open && onClose()}
      media={list.map((a, i) => {
        const state = states[i];
        return {
          src: ("url" in state && state.url) || BLANK_IMAGE,
          alt: a.name,
          caption:
            state.status === "ready"
              ? a.name
              : state.status === "loading"
                ? `Loading ${a.name}…`
                : `Couldn't load ${a.name}: ${state.error}`,
        };
      })}
      index={index}
      onIndexChange={onIndexChange}
      hasZoom
      xstyle={styles.viewer}
    />
  );
}
