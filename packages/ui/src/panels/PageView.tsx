import type {
  BrowserAgentAction,
  BrowserInput,
  BrowserModifiers,
  BrowserPageSize,
  BrowserView,
} from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  focusVars,
  radiusVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  type ClipboardEvent,
  type CompositionEvent,
  type InputEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { AgentMark } from "./AgentMark";

const FINGER = "1.5rem";

const styles = stylex.create({
  box: { position: "relative", height: "100%", overflow: "hidden" },
  // Around a page with a size of its own.
  stage: {
    height: "100%",
    backgroundColor: colorVars["--color-background-muted"],
  },
  scrolled: { overflow: "auto" },
  // The margins centre it, and a page that's too big can be scrolled to all of
  // its edges.
  sized: (width: number, height: number) => ({
    width: `${width}px`,
    height: `${height}px`,
    flexShrink: 0,
    marginBlock: "auto",
    marginInline: "auto",
    outlineWidth: "1px",
    outlineStyle: "solid",
    outlineColor: colorVars["--color-border"],
  }),
  // `STAGE_MARGIN` (`pageSize.ts`), which StyleX can't read.
  // Room to scroll to beyond the far edges, which margins aren't.
  room: {
    padding: "12px",
    minWidth: "100%",
    minHeight: "100%",
    width: "fit-content",
  },
  // As big as the picture it holds, so while the box is resized the page isn't
  // stretched until a picture in the new size is there.
  picture: { position: "absolute", top: 0, left: 0, transformOrigin: "0 0" },
  zoomed: (zoom: number) => ({ transform: `scale(${zoom})` }),
  // Only there to be typed in and pointed at.
  field: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    margin: 0,
    padding: 0,
    borderWidth: 0,
    resize: "none",
    overflow: "hidden",
    color: "transparent",
    caretColor: "transparent",
    backgroundColor: "transparent",
    outline: "none",
  },
  // Inside the box, which would cut it off.
  ring: {
    outlineWidth: focusVars["--focus-outline-width"],
    outlineStyle: focusVars["--focus-outline-style"],
    outlineColor: focusVars["--focus-outline-color"],
    outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})`,
  },
  cursor: (cursor: string) => ({ cursor }),
  // As DevTools shows a finger.
  finger: {
    position: "absolute",
    width: FINGER,
    height: FINGER,
    marginTop: `calc(${FINGER} / -2)`,
    marginLeft: `calc(${FINGER} / -2)`,
    borderRadius: radiusVars["--radius-full"],
    backgroundColor: "rgb(128 128 128 / 0.4)",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "rgb(255 255 255 / 0.6)",
    pointerEvents: "none",
  },
  pressed: { backgroundColor: "rgb(128 128 128 / 0.7)" },
  at: (x: number, y: number) => ({ left: `${x}px`, top: `${y}px` }),
});

/** A page as it was at one moment. */
export interface PagePicture {
  image: Blob;
  /** The picture's pixels per CSS pixel of the page. */
  scale: number;
}

export interface PageViewProps {
  /** The field that has the keyboard for the page. */
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** The pointer's shape over the page, a CSS keyword. */
  cursor: string;
  /** Which part of the app it's in. Moving it there keeps its elements, but
   * WebKit shows a canvas that was moved as empty until it's drawn on. */
  area: string;
  /** The page is on screen, and this big. */
  onView: (view: BrowserView) => void;
  /** Hands `draw` each new picture, until what it returns is called: then the
   * page is off screen. The next one waits until this one is drawn. */
  followPictures: (draw: (picture: PagePicture) => Promise<void>) => () => void;
  onInput: (event: BrowserInput) => void;
  /** Whether a key is the app's, wherever it's pressed. */
  isAppShortcut: (event: globalThis.KeyboardEvent) => boolean;
}

type Held = Pick<
  globalThis.MouseEvent,
  "altKey" | "ctrlKey" | "metaKey" | "shiftKey"
>;

const modifiersOf = (e: Held): BrowserModifiers => ({
  alt: e.altKey,
  ctrl: e.ctrlKey,
  meta: e.metaKey,
  shift: e.shiftKey,
});

// The keys of a paste, which the system's clipboard is for: the text comes as
// a `paste` event.
function pastes(e: globalThis.KeyboardEvent): boolean {
  if (e.key === "Insert") return e.shiftKey && !e.ctrlKey;
  return (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v";
}

// Keys that an input method or a dead key has taken: what they come to is an
// `input` or composition event.
const isComposed = (e: globalThis.KeyboardEvent) =>
  e.isComposing ||
  e.keyCode === 229 ||
  ["Dead", "Process", "Unidentified"].includes(e.key);

async function drawPicture(
  canvas: HTMLCanvasElement,
  { image, scale }: PagePicture,
) {
  const bitmap = await createImageBitmap(image);
  // Setting a size empties it, so only for a new one.
  if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
  }
  canvas.style.width = `${bitmap.width / scale}px`;
  canvas.style.height = `${bitmap.height / scale}px`;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
}

// Not from a picture that's kept: a newer one may be on its way.
function redraw(canvas: HTMLCanvasElement) {
  if (canvas.width === 0 || canvas.height === 0) return;
  canvas.getContext("2d")?.drawImage(canvas, 0, 0);
}

/** A page that's drawn elsewhere: its pictures, with an unseen text field over
 * them that passes on what's typed and pointed at. A field, because only one
 * gets the system's input methods and paste. */
export function PageView({
  label,
  size,
  zoom,
  onRefused,
  lastAction,
  fieldRef,
  cursor,
  area,
  onView,
  followPictures,
  onInput: sendInput,
  isAppShortcut,
}: PageViewProps & {
  label: string;
  /** The page's own size; null: as big as its box. */
  size: BrowserPageSize | null;
  /** How big it's drawn. Only the view knows. */
  zoom: number;
  /** An agent has the page, so it can only be looked at. Called when the user
   * clicks it all the same. */
  onRefused?: () => void;
  /** Shown where it was done. */
  lastAction?: BrowserAgentAction;
}) {
  const isWatched = onRefused !== undefined;
  const onInput = (input: BrowserInput) => {
    if (!isWatched) sendInput(input);
  };
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isComposing = useRef(false);
  // Listens to the window while a button is held, wherever the pointer goes.
  const held = useRef<AbortController | null>(null);
  // Not for a click: then the page has the focus the user gave it.
  const [hasRing, setHasRing] = useState(false);
  // Where the pointer is over a page that's touched, in the view's pixels.
  const [finger, setFinger] = useState<{ x: number; y: number } | null>(null);
  const [isPressed, setIsPressed] = useState(false);
  const hasTouch = !isWatched && (size?.hasTouch ?? false);

  function placeOf(e: { clientX: number; clientY: number }) {
    const box = boxRef.current?.getBoundingClientRect();
    return {
      x: (e.clientX - (box?.x ?? 0)) / zoom,
      y: (e.clientY - (box?.y ?? 0)) / zoom,
    };
  }

  function sendMouse(
    action: "move" | "down" | "up",
    e: MouseEvent | globalThis.MouseEvent,
  ) {
    const place = placeOf(e);
    if (hasTouch) {
      setFinger({ x: place.x * zoom, y: place.y * zoom });
      setIsPressed(e.buttons !== 0);
    }
    onInput({
      type: "mouse",
      action,
      ...place,
      button: e.button,
      buttons: e.buttons,
      clicks: e.detail,
      modifiers: modifiersOf(e),
    });
  }

  const measure = useEffectEvent(() => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return;
    onView({
      ...(size
        ? {
            width: size.width,
            height: size.height,
            emulated: {
              device: size.device,
              scale: size.scale,
              hasTouch: size.hasTouch,
            },
          }
        : // Up, so no edge of the box is left empty.
          { width: Math.ceil(box.width), height: Math.ceil(box.height) }),
      scale: window.devicePixelRatio,
      screen: { width: window.screen.width, height: window.screen.height },
    });
  });
  const follow = useEffectEvent(() =>
    followPictures(async (picture) => {
      if (canvasRef.current) await drawPicture(canvasRef.current, picture);
    }),
  );
  useEffect(() => {
    measure();
    const observer = new ResizeObserver(() => measure());
    if (boxRef.current) observer.observe(boxRef.current);
    // The scale changes with the screen, whatever the box does.
    const onResize = () => measure();
    window.addEventListener("resize", onResize);
    const unfollow = follow();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
      held.current?.abort();
      held.current = null;
      unfollow();
    };
  }, []);

  // The box may stay as it is, such as for another pixel ratio.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it measures
  useEffect(() => measure(), [size]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: where it was moved
  useEffect(() => {
    if (canvasRef.current) redraw(canvasRef.current);
  }, [area]);

  // React's own wheel listener can't keep the app from scrolling.
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (isWatched) return;
    e.preventDefault();
    // In pixels: the engines the app runs in count in nothing else.
    onInput({
      type: "wheel",
      ...placeOf(e),
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      modifiers: modifiersOf(e),
    });
  });
  useEffect(() => {
    const field = fieldRef.current;
    const listener = (e: WheelEvent) => onWheel(e);
    field?.addEventListener("wheel", listener, { passive: false });
    return () => field?.removeEventListener("wheel", listener);
  }, [fieldRef]);

  function onMouseDown(e: MouseEvent) {
    setHasRing(false);
    if (onRefused) {
      // The keyboard stays where it is.
      e.preventDefault();
      onRefused();
      return;
    }
    sendMouse("down", e);
    if (held.current) return;
    const controller = new AbortController();
    held.current = controller;
    const options = { capture: true, signal: controller.signal };
    window.addEventListener("mousemove", (m) => sendMouse("move", m), options);
    window.addEventListener(
      "mouseup",
      (m) => {
        if (m.button !== 0) m.preventDefault();
        sendMouse("up", m);
        if (m.buttons !== 0) return;
        controller.abort();
        held.current = null;
      },
      options,
    );
    // The middle button would paste here.
    if (e.button !== 0) {
      e.preventDefault();
      fieldRef.current?.focus({ preventScroll: true });
    }
  }

  function onKey(e: KeyboardEvent, isDown: boolean) {
    const key = e.nativeEvent;
    if (isWatched) return;
    if (isDown && isAppShortcut(key)) return;
    // What's typed for the page is no shortcut of what's around it.
    e.stopPropagation();
    if (isComposed(key) || pastes(key)) return;
    e.preventDefault();
    onInput({
      type: "key",
      isDown,
      key: key.key,
      code: key.code,
      keyCode: key.keyCode,
      location: key.location,
      isRepeat: key.repeat,
      isAltGraph: key.getModifierState?.("AltGraph") ?? false,
      modifiers: modifiersOf(key),
    });
  }

  function onPaste(e: ClipboardEvent) {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (text !== "") onInput({ type: "text", text });
  }

  function onCompositionEnd(e: CompositionEvent<HTMLTextAreaElement>) {
    isComposing.current = false;
    e.currentTarget.value = "";
    onInput(
      e.data === ""
        ? { type: "composing", text: "" }
        : { type: "text", text: e.data },
    );
  }

  // Text that no key press said: a dead key's, or an emoji picker's.
  function onText(e: InputEvent<HTMLTextAreaElement>) {
    const { inputType } = e.nativeEvent;
    if (isComposing.current || inputType?.includes("Composition")) return;
    const field = e.currentTarget;
    const text = field.value;
    field.value = "";
    if (text !== "") onInput({ type: "text", text });
  }

  const page = (
    <VStack
      ref={boxRef}
      xstyle={[
        styles.box,
        size && styles.sized(size.width * zoom, size.height * zoom),
      ]}
    >
      <canvas
        ref={canvasRef}
        aria-hidden
        {...stylex.props(styles.picture, styles.zoomed(zoom))}
      />
      <textarea
        ref={fieldRef}
        aria-label={label}
        readOnly={isWatched}
        tabIndex={isWatched ? -1 : undefined}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onFocus={() => setHasRing(!held.current)}
        onBlur={() => setHasRing(false)}
        onMouseDown={onMouseDown}
        onMouseMove={(e) => {
          if (!held.current) sendMouse("move", e);
        }}
        // Off the page, so what it shows under the pointer goes.
        onMouseLeave={(e) => {
          if (held.current) return;
          setFinger(null);
          onInput({
            type: "mouse",
            action: "move",
            x: -1,
            y: -1,
            button: 0,
            buttons: 0,
            clicks: 0,
            modifiers: modifiersOf(e),
          });
        }}
        // The page has its own, which a right click gets like any other.
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => onKey(e, true)}
        onKeyUp={(e) => onKey(e, false)}
        onPaste={onPaste}
        onCompositionStart={() => {
          isComposing.current = true;
        }}
        onCompositionUpdate={(e) =>
          onInput({ type: "composing", text: e.data })
        }
        onCompositionEnd={onCompositionEnd}
        onInput={onText}
        {...stylex.props(
          styles.field,
          styles.cursor(isWatched ? "default" : hasTouch ? "none" : cursor),
          hasRing && styles.ring,
        )}
      />
      {isWatched && lastAction?.at && (
        <AgentMark
          x={lastAction.at[0] * zoom}
          y={lastAction.at[1] * zoom}
          number={lastAction.number}
        />
      )}
      {hasTouch && finger && (
        <VStack
          aria-hidden
          xstyle={[
            styles.finger,
            isPressed && styles.pressed,
            styles.at(finger.x, finger.y),
          ]}
        />
      )}
    </VStack>
  );
  // The same elements around it either way: another would start the page over.
  return (
    <VStack
      xstyle={[
        styles.box,
        size && styles.stage,
        // To fit it needs no scrollbars, which would take of its room.
        size?.zoom != null && styles.scrolled,
      ]}
    >
      <VStack xstyle={size ? styles.room : styles.box}>{page}</VStack>
    </VStack>
  );
}
