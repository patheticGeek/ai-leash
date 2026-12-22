import { formatBytes } from "@ai-leash/core/text";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ImageOff } from "lucide-react";
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  clampZoom,
  fitScale,
  wheelZoomFactor,
  type Zoom,
  zoomForKey,
} from "../lib/zoom";
import { MediaBar, ZoomControls } from "./MediaBar";

const styles = stylex.create({
  host: {
    position: "relative",
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    height: "100%",
  },
  // Scrolls when the image is bigger than the pane; `margin: auto` on the
  // image centres it when it's smaller without clipping its top-left when
  // it's bigger (which centring the flex box would).
  viewport: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    overflow: "auto",
    padding: spacingVars["--spacing-4"],
    outline: "none",
  },
  image: {
    display: "block",
    margin: "auto",
    flexShrink: 0,
    maxWidth: "none",
  },
  size: (width: number, height: number) => ({ width, height }),
});

// An SVG with no size of its own gets the browser's default replaced size.
const FALLBACK_SIZE = { width: 300, height: 150 };

/** Shows an image fitted to its pane, with zoom: the bar's buttons, `+`
 * `-` `0` (fit) `1` (100%) while it has focus, and Ctrl+scroll or pinch.
 * The bar gives its size in pixels and, with `byteSize`, in bytes. */
export default function ImageView({
  src,
  alt,
  byteSize,
}: {
  src: string;
  alt: string;
  byteSize?: number;
}) {
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [natural, setNatural] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  // Where a Ctrl+scroll or pinch happened, so the point under the pointer
  // stays put as the image grows or shrinks around it.
  const anchor = useRef<{ x: number; y: number; fx: number; fy: number }>(null);

  const size = natural ?? FALLBACK_SIZE;
  const scale = zoom === "fit" ? fitScale(size, box) : zoom;
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));

  // The pane's inner size, which Fit fills.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      setBox({
        width: el.clientWidth - 2 * pad,
        height: el.clientHeight - 2 * pad,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Ctrl+scroll (and a Chromium/Windows trackpad pinch, which arrives as
  // one) and WebKit's pinch gestures zoom the image, not the page.
  // Registered by hand: React's wheel listener is passive, so it can't
  // stop the page from zooming or scrolling.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const zoomAt = (clientX: number, clientY: number, next: number) => {
      const image = imageRef.current;
      if (image) {
        const rect = el.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        anchor.current = {
          x,
          y,
          fx: (el.scrollLeft + x - image.offsetLeft) / image.offsetWidth,
          fy: (el.scrollTop + y - image.offsetTop) / image.offsetHeight,
        };
      }
      setZoom(next);
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(
        e.clientX,
        e.clientY,
        clampZoom(scale * wheelZoomFactor(e.deltaY)),
      );
    };
    // Safari/WebKit's `GestureEvent` (macOS trackpads): `scale` is relative
    // to where the pinch started.
    let pinchStart = scale;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      pinchStart = scale;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & {
        scale: number;
        clientX: number;
        clientY: number;
      };
      zoomAt(g.clientX, g.clientY, clampZoom(pinchStart * g.scale));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [scale]);

  // After a pointer zoom, scroll so the anchored point is back under it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new size has laid out
  useLayoutEffect(() => {
    const a = anchor.current;
    const el = viewportRef.current;
    const image = imageRef.current;
    anchor.current = null;
    if (!a || !el || !image) return;
    el.scrollLeft = image.offsetLeft + a.fx * image.offsetWidth - a.x;
    el.scrollTop = image.offsetTop + a.fy * image.offsetHeight - a.y;
  }, [width, height]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const next = zoomForKey(e.key, scale);
    if (next === null) return;
    e.preventDefault();
    setZoom(next);
  }

  if (failedSrc === src) {
    return (
      <VStack padding={6}>
        <EmptyState
          isCompact
          icon={<Icon icon={ImageOff} size="lg" color="secondary" />}
          title="Can't show this image"
          description="It may be damaged, or in a format this system can't decode."
        />
      </VStack>
    );
  }

  const info = [
    natural ? `${natural.width} × ${natural.height}` : null,
    byteSize !== undefined ? formatBytes(byteSize) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <VStack xstyle={styles.host}>
      <VStack
        ref={viewportRef}
        role="group"
        aria-label={`Image ${alt}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        xstyle={styles.viewport}
      >
        <img
          ref={imageRef}
          src={src}
          alt={alt}
          draggable={false}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            setNatural(
              naturalWidth > 0 && naturalHeight > 0
                ? { width: naturalWidth, height: naturalHeight }
                : null,
            );
          }}
          onError={() => setFailedSrc(src)}
          {...stylex.props(styles.image, styles.size(width, height))}
        />
      </VStack>
      <MediaBar label="Image" info={info}>
        <ZoomControls zoom={zoom} scale={scale} onZoom={setZoom} />
      </MediaBar>
    </VStack>
  );
}
