// One list of the nav panel, a tree or a flat list, on `useRowList`: one tab
// stop, arrows inside. Its rows render themselves (`ThreadRow`, `ProjectRow`,
// …) and carry their own `onClick`, which Enter runs too.
//
// With `isScrollable` the list scrolls on its own under its section's fixed
// title, with a fade at whichever edge has more out of view; it's then the
// scroll box PgUp and PgDn page through.

import { VStack } from "@astryxdesign/core/Stack";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { useRowList } from "../primitives/useRowList";

const styles = stylex.create({
  // A SideNavItem lays its children out in a grid that takes the rows'
  // min-content width, so long titles push the end slots out of the rail.
  // Containing the inline size keeps the rows inside it.
  contained: { contain: "inline-size" },
  frame: { position: "relative", minHeight: 0, flexShrink: 1 },
  // Out into the side nav's inline padding, so focus rings at the rows'
  // edges aren't clipped by the scroll box.
  viewport: {
    minHeight: 0,
    flexShrink: 1,
    overflowY: "auto",
    overflowX: "hidden",
    marginInline: `calc(-1 * ${spacingVars["--spacing-2"]})`,
    paddingInline: spacingVars["--spacing-2"],
  },
  // A fade at a list's top or bottom edge while there's more scrolled out
  // of view that way, like the transcript's top fade: the side nav's
  // background (AppShell's nav wash) to transparent.
  fade: {
    position: "absolute",
    insetInline: `calc(-1 * ${spacingVars["--spacing-2"]})`,
    height: spacingVars["--spacing-6"],
    zIndex: 1,
    pointerEvents: "none",
    opacity: 0,
    transitionProperty: "opacity",
    transitionDuration: "150ms",
  },
  fadeTop: {
    insetBlockStart: 0,
    backgroundImage: `linear-gradient(to bottom, ${colorVars["--color-background-body"]}, transparent)`,
  },
  fadeBottom: {
    insetBlockEnd: 0,
    backgroundImage: `linear-gradient(to top, ${colorVars["--color-background-body"]}, transparent)`,
  },
  fadeShown: { opacity: 1 },
});

// Which ends of a scroll box have more scrolled out of view, kept current on
// scroll and whenever the box or its content changes size.
function useScrollEdges(
  viewportRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  isActive: boolean,
) {
  const [edges, setEdges] = useState({ above: false, below: false });
  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!isActive || !viewport || !content) return;
    const update = () => {
      const above = viewport.scrollTop > 0;
      const below =
        viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1;
      setEdges((e) =>
        e.above === above && e.below === below ? e : { above, below },
      );
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(content);
    return () => {
      viewport.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [viewportRef, contentRef, isActive]);
  return edges;
}

export function NavList({
  label,
  ids,
  selectedId,
  isTree = false,
  isScrollable = false,
  gap = 1,
  onExpandedChange,
  children,
}: {
  label: string;
  // The rows on screen, in order, by id.
  ids: readonly string[];
  selectedId: string | null;
  isTree?: boolean;
  isScrollable?: boolean;
  gap?: 0 | 0.5 | 1;
  onExpandedChange?: (id: string, isExpanded: boolean) => void;
  children: ReactNode;
}) {
  const { listProps } = useRowList({
    ids,
    selectedId,
    role: isTree ? "tree" : "listbox",
    onExpandedChange,
  });
  const contentRef = useRef<HTMLDivElement>(null);
  const { above, below } = useScrollEdges(
    listProps.ref,
    contentRef,
    isScrollable,
  );
  const list = (
    <VStack
      {...listProps}
      aria-label={label}
      xstyle={isScrollable && styles.viewport}
    >
      <VStack ref={contentRef} gap={gap} xstyle={styles.contained}>
        {children}
      </VStack>
    </VStack>
  );
  if (!isScrollable) return list;
  return (
    <VStack xstyle={styles.frame}>
      <VStack
        aria-hidden
        xstyle={[styles.fade, styles.fadeTop, above && styles.fadeShown]}
      />
      {list}
      <VStack
        aria-hidden
        xstyle={[styles.fade, styles.fadeBottom, below && styles.fadeShown]}
      />
    </VStack>
  );
}
