import { formatBytes } from "@ai-leash/core/text";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { VStack } from "@astryxdesign/core/Stack";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronUp, FileWarning, Lock } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { MediaBar, ZoomControls } from "./MediaBar";
import { openPdf, type PdfDocument } from "./pdfjs";
import { clampZoom, wheelZoomFactor, type Zoom, zoomForKey } from "./zoom";

const styles = stylex.create({
  host: {
    position: "relative",
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    height: "100%",
  },
  viewport: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    overflow: "auto",
    outline: "none",
  },
  // Pages one under another, centred, with room at the end so the last
  // one clears the bar.
  pages: {
    alignItems: "center",
    width: "max-content",
    minWidth: "100%",
    paddingBlock: spacingVars["--spacing-4"],
    paddingBlockEnd: spacingVars["--spacing-12"],
    paddingInline: spacingVars["--spacing-4"],
  },
  // A page's box keeps its size before (and while) it's drawn, so the
  // scrollbar and the page count are right from the start.
  page: {
    flexShrink: 0,
    backgroundColor: colorVars["--color-background-card"],
  },
  pageSize: (width: number, height: number) => ({ width, height }),
  pageImage: { display: "block", width: "100%", height: "100%" },
});

// Points (pdf.js's scale 1) to CSS pixels: a page at 100% is its printed
// size on a 96 dpi screen, as in a browser's PDF viewer.
const CSS_PER_POINT = 96 / 72;
// A drawn page never exceeds this many device pixels (WebKit's canvas cap
// is about 16.7M), so deep zoom stays sharp enough without failing.
const MAX_CANVAS_PIXELS = 16_000_000;
// How long a zoom settles before pages are redrawn at the new scale; until
// then the old drawing is stretched.
const REDRAW_DELAY_MS = 150;

type PageSize = { width: number; height: number };

type LoadState =
  | { status: "loading" }
  | { status: "error"; isLocked: boolean }
  | { status: "ready"; doc: PdfDocument; sizes: PageSize[] };

/** Shows a PDF's pages one under another, drawn as they scroll into view:
 * zoom (fit to width by default; `+` `-` `0` `1`, Ctrl+scroll or pinch)
 * and paging (the bar's arrows, PageUp/PageDown, scrolling). Text isn't
 * selectable — the pages are pictures. */
export default function PdfView({
  data,
  name,
  canOpenOutside = true,
}: {
  data: Uint8Array;
  name: string;
  // There's a default app to open it in instead.
  canOpenOutside?: boolean;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [boxWidth, setBoxWidth] = useState(0);
  const [page, setPage] = useState(1);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  // The share of the way down to keep across a zoom.
  const carried = useRef<number | null>(null);

  useEffect(() => {
    let isCurrent = true;
    let task: Awaited<ReturnType<typeof openPdf>> | null = null;
    setState({ status: "loading" });
    openPdf(data)
      .then(async (t) => {
        task = t;
        if (!isCurrent) return void t.destroy();
        const doc = await t.promise;
        const sizes: PageSize[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const viewport = (await doc.getPage(i)).getViewport({ scale: 1 });
          sizes.push({ width: viewport.width, height: viewport.height });
        }
        if (isCurrent) setState({ status: "ready", doc, sizes });
      })
      .catch((e: unknown) => {
        if (!isCurrent) return;
        const isLocked = (e as { name?: string })?.name === "PasswordException";
        setState({ status: "error", isLocked });
      });
    return () => {
      isCurrent = false;
      void task?.destroy();
    };
  }, [data]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setBoxWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const sizes = state.status === "ready" ? state.sizes : [];
  const widest = Math.max(1, ...sizes.map((s) => s.width * CSS_PER_POINT));
  // Fit is to the pane's width, less the page column's padding.
  const fit = clampZoom(
    Math.max(1, boxWidth - 2 * remToPx(1)) / Math.max(1, widest),
  );
  const scale = zoom === "fit" ? fit : zoom;

  function changeZoom(next: Zoom) {
    const el = viewportRef.current;
    if (el && el.scrollHeight > el.clientHeight) {
      carried.current = el.scrollTop / el.scrollHeight;
    }
    setZoom(next);
  }

  // Keep the reader's place across a zoom.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new scale has laid out
  useLayoutEffect(() => {
    const el = viewportRef.current;
    const fraction = carried.current;
    carried.current = null;
    if (el && fraction !== null) el.scrollTop = fraction * el.scrollHeight;
  }, [scale]);

  // Ctrl+scroll and pinch zoom (see `ImageView`).
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      changeZoom(clampZoom(scale * wheelZoomFactor(e.deltaY)));
    };
    let pinchStart = scale;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      pinchStart = scale;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      changeZoom(
        clampZoom(pinchStart * (e as Event & { scale: number }).scale),
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  });

  // The page at the top of the pane (its middle, rather: a page mostly
  // scrolled past isn't the one being read).
  function onScroll() {
    const el = viewportRef.current;
    const column = pagesRef.current;
    if (!el || !column) return;
    const line = el.scrollTop + el.clientHeight / 3;
    let current = 1;
    for (let i = 0; i < column.children.length; i++) {
      const child = column.children[i] as HTMLElement;
      if (child.offsetTop <= line) current = i + 1;
      else break;
    }
    setPage(current);
  }

  function goToPage(n: number) {
    const el = viewportRef.current;
    const child = pagesRef.current?.children[n - 1] as HTMLElement | undefined;
    if (!el || !child) return;
    el.scrollTo({ top: child.offsetTop - remToPx(1) });
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const next = zoomForKey(e.key, scale);
    if (next === null) return;
    e.preventDefault();
    changeZoom(next);
  }

  if (state.status === "error") {
    return (
      <VStack padding={6}>
        <EmptyState
          isCompact
          icon={
            <Icon
              icon={state.isLocked ? Lock : FileWarning}
              size="lg"
              color="secondary"
            />
          }
          title={
            state.isLocked
              ? "This PDF is password-protected"
              : "Can't show this PDF"
          }
          description={
            state.isLocked
              ? canOpenOutside
                ? "Open it in your default app to enter its password."
                : "Open it on your computer to enter its password."
              : canOpenOutside
                ? "It may be damaged. Try opening it in your default app."
                : "It may be damaged."
          }
        />
      </VStack>
    );
  }

  const pageCount = sizes.length;
  return (
    <VStack xstyle={styles.host}>
      <VStack
        ref={viewportRef}
        role="document"
        aria-label={name}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={onScroll}
        xstyle={styles.viewport}
      >
        {state.status === "loading" ? (
          <VStack padding={4} gap={4} hAlign="center">
            <Skeleton width={280} height={360} />
          </VStack>
        ) : (
          <VStack ref={pagesRef} gap={4} xstyle={styles.pages}>
            {sizes.map((size, i) => (
              <PdfPage
                // biome-ignore lint/suspicious/noArrayIndexKey: pages are their numbers
                key={i}
                doc={state.doc}
                number={i + 1}
                width={size.width * CSS_PER_POINT * scale}
                height={size.height * CSS_PER_POINT * scale}
                viewportRef={viewportRef}
              />
            ))}
          </VStack>
        )}
      </VStack>
      <MediaBar
        label="PDF"
        info={
          pageCount > 0
            ? `Page ${page} of ${pageCount} · ${formatBytes(data.length)}`
            : formatBytes(data.length)
        }
      >
        <Button
          label="Previous page"
          tooltip="Previous page"
          variant="ghost"
          size="sm"
          isIconOnly
          icon={<Icon icon={ChevronUp} size="sm" />}
          isDisabled={page <= 1}
          onClick={() => goToPage(page - 1)}
        />
        <Button
          label="Next page"
          tooltip="Next page"
          variant="ghost"
          size="sm"
          isIconOnly
          icon={<Icon icon={ChevronDown} size="sm" />}
          isDisabled={page >= pageCount}
          onClick={() => goToPage(page + 1)}
        />
        <ZoomControls
          zoom={zoom}
          scale={scale}
          fitLabel="Fit width"
          onZoom={changeZoom}
        />
      </MediaBar>
    </VStack>
  );
}

function remToPx(rem: number): number {
  return (
    rem *
    (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16)
  );
}

// Draws page `number` `width` CSS pixels wide, at the screen's pixel
// density (capped), off-screen; null when cancelled first.
async function drawPage(
  doc: PdfDocument,
  number: number,
  width: number,
  drawing: { isCancelled: boolean; cancel: () => void },
): Promise<Blob | null> {
  const page = await doc.getPage(number);
  if (drawing.isCancelled) return null;
  const base = page.getViewport({ scale: 1 });
  let ratio = (width * window.devicePixelRatio) / base.width;
  const pixels = base.width * base.height * ratio * ratio;
  if (pixels > MAX_CANVAS_PIXELS)
    ratio *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  const viewport = page.getViewport({ scale: ratio });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const task = page.render({ canvas, viewport });
  drawing.cancel = () => task.cancel();
  await task.promise;
  const blob = drawing.isCancelled
    ? null
    : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  // Release the canvas's memory now rather than at the next GC.
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

// One page: its box at once, its drawing while it's near the view. Drawn
// to an off-screen canvas and shown as an image, then dropped again when
// scrolled far away, so a long PDF doesn't hold every page in memory.
function PdfPage({
  doc,
  number,
  width,
  height,
  viewportRef,
}: {
  doc: PdfDocument;
  number: number;
  width: number;
  height: number;
  viewportRef: RefObject<HTMLDivElement | null>;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [isNear, setIsNear] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsNear(entry.isIntersecting),
      { root: viewportRef.current, rootMargin: "100% 0%" },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [viewportRef]);

  useEffect(() => {
    if (!isNear) {
      setUrl(null);
      return;
    }
    let isCurrent = true;
    let made: string | null = null;
    const drawing = { isCancelled: false, cancel: () => {} };
    const timer = setTimeout(() => {
      drawPage(doc, number, width, drawing).then(
        (blob) => {
          if (!blob || !isCurrent) return;
          made = URL.createObjectURL(blob);
          setUrl(made);
        },
        // Cancelled by a newer drawing, or a page pdf.js can't draw: the
        // box keeps what it had.
        () => {},
      );
    }, REDRAW_DELAY_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
      drawing.isCancelled = true;
      drawing.cancel();
      // The drawing stays on screen, stretched, until the next one lands;
      // its URL goes when that replaces it.
      if (made) {
        const stale = made;
        setTimeout(() => URL.revokeObjectURL(stale), 1000);
      }
    };
  }, [doc, number, width, isNear]);

  return (
    <VStack
      ref={boxRef}
      role="img"
      aria-label={`Page ${number}`}
      xstyle={[styles.page, styles.pageSize(width, height)]}
    >
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          {...stylex.props(styles.pageImage)}
        />
      )}
    </VStack>
  );
}
