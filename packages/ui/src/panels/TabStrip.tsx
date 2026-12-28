import type { ThreadAttentionKind } from "@ai-leash/core/workspace";
import { Badge } from "@astryxdesign/core/Badge";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { StackItem } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { defineTheme, Theme, useTheme } from "@astryxdesign/core/theme";
import {
  borderVars,
  colorVars,
  radiusVars,
  sizeVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import * as stylex from "@stylexjs/stylex";
import { type LucideIcon, X } from "lucide-react";
import {
  type CSSProperties,
  type DOMAttributes,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { defaultThemeSlug, themes } from "../astryx-themes";
import { ATTENTION_LOOK } from "../nav/attentionLook";
import { type RowAction, rowMenuItems } from "../primitives/rowActions";
import { clipTitle, isClippedTitle } from "./tabTitle";

// The highlight sits mid-image and the image is 3x the text's width, so at
// both ends of the sweep the text only sees flat dim text — the loop restarts
// seamlessly instead of jumping. No-repeat keeps a second tile from showing
// the highlight again at the end.
const shineSweep = stylex.keyframes({
  from: { backgroundPosition: "100% 0" },
  to: { backgroundPosition: "0% 0" },
});
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const DIM = colorVars["--color-text-disabled"];
const BRIGHT = colorVars["--color-text-primary"];

const styles = stylex.create({
  // Lets the strip shrink below its tabs' width and scroll instead.
  strip: { minWidth: 0 },
  // The selected underline sits on the band's bottom edge, not 1px under
  // the tab: the tabs (size sm) are centred in the taller band, so drop the
  // indicator through the gap below them (the strip already bleeds by that
  // much, so it isn't clipped).
  tabList: {
    minWidth: 0,
    "--_tab-indicator-bottom": `calc(-1 * ((${spacingVars["--spacing-9"]} - ${sizeVars["--size-element-sm"]}) / 2))`,
  },
  dragging: { opacity: 0.4 },
  // Where a tab dragged from the other strip will land: a tab's box, dashed as
  // a dragged board card's place is.
  placeholder: {
    flexShrink: 0,
    alignSelf: "center",
    height: sizeVars["--size-element-sm"],
    borderRadius: radiusVars["--radius-element"],
    borderWidth: borderVars["--border-width"],
    borderStyle: "dashed",
    borderColor: colorVars["--color-border-emphasized"],
    backgroundColor: colorVars["--color-background-muted"],
  },
  // The context menu's trigger wrapper takes no box, so the tab stays a
  // direct flex child of the strip.
  menuTrigger: { display: "contents" },
  // A tab whose thread waits for the user: its title in the icon's amber.
  attention: { color: colorVars["--color-text-warning"] },
  // A running tab's label until it's opened: a light sweeping across it.
  shining: {
    backgroundImage: `linear-gradient(100deg, ${DIM} 40%, ${BRIGHT} 50%, ${DIM} 60%)`,
    backgroundSize: "300% 100%",
    backgroundRepeat: "no-repeat",
    backgroundPosition: { default: "100% 0", [REDUCED_MOTION]: "50% 0" },
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    color: "transparent",
    animationName: { default: shineSweep, [REDUCED_MOTION]: "none" },
    animationDuration: "2.2s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
});

// A strip with no scroll arrows: TabList's overflow keeps its edge fade on
// the side(s) with hidden tabs, and wheel, drag and focus still scroll it.
// The arrows are their own theme part, so a nested Theme over the app's
// (the pattern Tab's docs give for restyling one strip) hides them here and
// nowhere else.
const arrowlessTheme = defineTheme({
  name: "ai-leash-tab-strip-arrowless",
  extends: themes[defaultThemeSlug],
  components: {
    "tab-scroll-button": { base: { display: "none" } },
  },
});

// A mouse wheel only scrolls vertically, which a one-row strip can't; turn
// it sideways onto the strip's scroller (the element that overflows).
function scrollStripSideways(e: WheelEvent<HTMLElement>) {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  let el = e.target as HTMLElement | null;
  while (el && el !== e.currentTarget) {
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft += e.deltaY;
      return;
    }
    el = el.parentElement;
  }
}

// The tone of a tab's kind icon: what its run or status is.
export type TabIconTone =
  | "secondary"
  | "accent"
  | "success"
  | "warning"
  | "error";

export interface StripTab {
  id: string;
  title: string;
  // What hovering the tab shows (a file's path), instead of its title
  // when that's clipped.
  tooltip?: string;
  icon: LucideIcon;
  iconTone?: TabIconTone;
  // Its thread waits for the user, and isn't on screen: the amber icon of the
  // nav panel's row in place of the kind's, and an amber title. Wins over
  // `iconTone` and `isShining`.
  attention?: ThreadAttentionKind | null;
  // Something runs in it that isn't on screen: its title shines.
  isShining?: boolean;
  // A running count after the title.
  count?: number;
  hasUnsavedChanges?: boolean;
  isClosable?: boolean;
  // Its menu, before Close, which every closable tab's menu ends with.
  actions?: readonly RowAction[];
  onDoubleClick?: () => void;
}

// What a drag library puts on a tab (dnd-kit's `useSortable`): spread onto
// the `Tab` itself, so no wrapper sits between the TabList and its tabs.
export interface TabDragProps extends DOMAttributes<HTMLElement> {
  ref?: (el: HTMLElement | null) => void;
  // The live pointer offset; there's no token for one.
  style?: CSSProperties;
  isDragging?: boolean;
}

// Draws one tab. `changes` is for what only the tab's own component knows
// (a hook per tab, like whether its side thread is running).
export type DrawTab = (
  drag: TabDragProps,
  changes?: Partial<Omit<StripTab, "id" | "isClosable">>,
) => ReactNode;

// Where a tab being dragged here would land: shown among the tabs at `index`,
// with its icon and title.
export interface TabPlaceholder {
  index: number;
  title: string;
  icon: LucideIcon;
}

export interface TabStripProps {
  tabs: readonly StripTab[];
  // The selected tab's id ("" for none).
  value: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  // Names the strip for assistive technology.
  label: string;
  // false: overflowing tabs show only the edge fade, no arrow buttons.
  hasScrollArrows?: boolean;
  // Lets the app make each tab draggable: draws the tab through `draw`, from
  // a component of its own that can call the drag library's hooks.
  renderTab?: (tab: StripTab, draw: DrawTab) => ReactNode;
  // Tells strips apart for `tabSlotAt`.
  name?: string;
  placeholder?: TabPlaceholder | null;
}

// The tab strip of a pane: an underline `TabList` at size sm, for the pane's
// top band. One tab stop (`TabList`'s own roving one): ← → Home End move and
// Enter or Space selects. On the focused tab, Delete or Ctrl/⌘+W closes it,
// and Shift+F10 or the Menu key opens its menu. When a focused tab closes,
// focus goes to the tab selected next.
export function TabStrip({
  tabs,
  value,
  onSelect,
  onClose,
  label,
  hasScrollArrows = true,
  renderTab,
  name,
  placeholder = null,
}: TabStripProps) {
  const { mode } = useTheme();
  const stripRef = useRef<HTMLElement>(null);
  // Where the tab being closed from the keyboard was.
  const closedAt = useRef<number | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the tabs change, which is when the closed one is gone
  useEffect(() => {
    const at = closedAt.current;
    closedAt.current = null;
    const active = document.activeElement;
    if (at === null || (active !== null && active !== document.body)) return;
    const all = [
      ...(stripRef.current?.querySelectorAll<HTMLElement>("[data-tab-value]") ??
        []),
    ];
    const next =
      all.find((el) => el.dataset.tabValue === value) ??
      all[Math.min(at, all.length - 1)];
    next?.focus();
  }, [tabs]);

  // A page names its tab once it has loaded, which can push the selected tab
  // past the strip's edge; `TabList` only follows a new selection or width.
  const selectedTitle = tabs.find((tab) => tab.id === value)?.title;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the selected tab's title changes
  useEffect(() => {
    const all =
      stripRef.current?.querySelectorAll<HTMLElement>("[data-tab-value]");
    [...(all ?? [])]
      .find((el) => el.dataset.tabValue === value)
      ?.scrollIntoView({
        behavior: "instant",
        block: "nearest",
        inline: "nearest",
      });
  }, [selectedTitle]);

  const drawnTabs = tabs.map((tab, index) => {
    const draw: DrawTab = (drag, changes) => (
      <DrawnTab
        key={tab.id}
        tab={{ ...tab, ...changes }}
        drag={drag}
        onClose={
          tab.isClosable
            ? (isFocused) => {
                if (isFocused) closedAt.current = index;
                onClose(tab.id);
              }
            : undefined
        }
      />
    );
    return renderTab ? renderTab(tab, draw) : draw({});
  });
  if (placeholder) {
    drawnTabs.splice(
      Math.min(placeholder.index, drawnTabs.length),
      0,
      <Placeholder
        key="placeholder"
        title={placeholder.title}
        icon={placeholder.icon}
      />,
    );
  }

  const strip = (
    <TabList
      aria-label={label}
      value={value}
      onChange={onSelect}
      size="sm"
      xstyle={styles.tabList}
    >
      {drawnTabs}
    </TabList>
  );

  return (
    <StackItem
      ref={stripRef}
      data-tab-strip={name}
      size="fill"
      xstyle={styles.strip}
      onWheel={scrollStripSideways}
    >
      {hasScrollArrows ? (
        strip
      ) : (
        <Theme theme={arrowlessTheme} mode={mode}>
          {strip}
        </Theme>
      )}
    </StackItem>
  );
}

// The place a tab dragged from the other strip would take. Not a tab: nothing to
// select or reach by keyboard, and hidden from assistive technology, which
// has no drag to follow.
function Placeholder({ title, icon }: { title: string; icon: LucideIcon }) {
  return (
    <HStack
      as="span"
      aria-hidden
      data-tab-placeholder=""
      gap={1.5}
      paddingInline={2}
      vAlign="center"
      xstyle={styles.placeholder}
    >
      <Icon icon={icon} size="sm" color="secondary" />
      <Text type="label" size="xsm" color="secondary" maxLines={1}>
        {clipTitle(title)}
      </Text>
    </HStack>
  );
}

// One tab of the strip: its kind's icon, then its title, then any status.
// A Tab is a <button>, so a close IconButton can't go inside it (a button in
// a button is invalid) and one beside it breaks the hover pill and the
// selected underline. So, like a browser tab, the close control lives in
// the Tab's own icon slot: while the pointer is over the tab or it has
// keyboard focus, the kind icon gives way to an × in the same box, so
// nothing shifts. The × is the mouse's: no tab stop, and out of the
// accessibility tree, since Delete, Ctrl+W and the menu's Close are the same
// thing. Pressing it doesn't start a drag; middle-click anywhere on the tab
// closes it too. A tab that can't be closed keeps its icon.
function DrawnTab({
  tab,
  drag,
  onClose,
}: {
  tab: StripTab;
  drag: TabDragProps;
  // `isFocused`: the tab had focus, which should move on to the next one.
  onClose?: (isFocused: boolean) => void;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isOverClose, setIsOverClose] = useState(false);
  // No tooltip then: it would open over the menu.
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeRef = useRef<HTMLElement>(null);
  const tabRef = useRef<HTMLElement | null>(null);
  const menuOpenedAt = useRef(Number.NEGATIVE_INFINITY);
  const { isDragging, ref: dragRef, ...dragProps } = drag;
  const closeLabel = `Close ${tab.title}`;
  // A clipped title shows in full on hover.
  const tooltip =
    tab.tooltip ?? (isClippedTitle(tab.title) ? tab.title : undefined);
  const close = () => onClose?.(tabRef.current === document.activeElement);

  const actions: RowAction[] = [
    ...(tab.actions ?? []),
    ...(onClose
      ? [
          {
            id: "close",
            label: "Close",
            icon: X,
            shortcut: "Delete",
            isSeparated: true,
            // The menu has focus by now, and hands it back to the tab, which
            // is gone.
            onSelect: () => onClose(true),
          },
        ]
      : []),
  ];

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    dragProps.onKeyDown?.(e);
    const isMenuKey =
      (e.key === "F10" && e.shiftKey) || e.key === "ContextMenu";
    if (isMenuKey && actions.length > 0) {
      e.preventDefault();
      // At the tab's own corner: the menu's trigger has no box to anchor to.
      const box = e.currentTarget.getBoundingClientRect();
      menuOpenedAt.current = performance.now();
      e.currentTarget.dispatchEvent(
        new window.MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: box.left,
          clientY: box.bottom,
        }),
      );
      return;
    }
    if (!onClose) return;
    const isCloseKey =
      e.key === "Delete" ||
      ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w");
    if (isCloseKey) {
      e.preventDefault();
      close();
    }
  }

  const attention = tab.attention ? ATTENTION_LOOK[tab.attention] : null;
  const shownIcon =
    onClose && (isHovered || isFocused) ? (
      <>
        <HStack
          as="span"
          ref={closeRef}
          aria-hidden
          align="center"
          onPointerEnter={() => setIsOverClose(true)}
          onPointerLeave={() => setIsOverClose(false)}
          // No drag, no press feedback, no focus move off the tab.
          onPointerDown={(e: PointerEvent) => {
            if (e.button === 0) e.stopPropagation();
          }}
          onMouseDown={(e: MouseEvent) => {
            if (e.button === 0) e.preventDefault();
          }}
          onClick={(e: MouseEvent) => {
            e.stopPropagation();
            close();
          }}
        >
          <Icon icon={X} size="sm" color="secondary" />
        </HStack>
        {/* A tab with a tooltip of its own says it there (below). */}
        {tooltip === undefined && (
          <Tooltip
            anchorRef={closeRef}
            content={closeLabel}
            isEnabled={!isMenuOpen}
          />
        )}
      </>
    ) : (
      <Icon
        icon={attention?.icon ?? tab.icon}
        size="sm"
        color={attention ? "warning" : (tab.iconTone ?? "secondary")}
      />
    );
  // The words stay in the tab's name while the × has the icon's place, which
  // is when the tab is focused and read out.
  const icon = attention ? (
    <>
      {shownIcon}
      <VisuallyHidden>{attention.label}</VisuallyHidden>
    </>
  ) : (
    shownIcon
  );

  const drawn = (
    <Tab
      {...dragProps}
      ref={(el: HTMLElement | null) => {
        dragRef?.(el);
        tabRef.current = el;
      }}
      value={tab.id}
      label={clipTitle(tab.title)}
      icon={icon}
      xstyle={[
        attention ? styles.attention : tab.isShining && styles.shining,
        isDragging && styles.dragging,
      ]}
      endContent={
        tab.count ? (
          <Badge variant="info" label={tab.count} />
        ) : tab.hasUnsavedChanges ? (
          <StatusDot variant="neutral" label="Unsaved changes" />
        ) : undefined
      }
      aria-keyshortcuts={onClose ? "Delete Control+W" : undefined}
      onDoubleClick={tab.onDoubleClick}
      onKeyDown={onKeyDown}
      {...(onClose && {
        onPointerEnter: () => setIsHovered(true),
        onPointerLeave: () => {
          setIsHovered(false);
          setIsOverClose(false);
        },
        // Keyboard focus only: a click also focuses the tab, and that
        // shouldn't leave its × showing once the pointer moves off.
        onFocus: (e: FocusEvent<HTMLElement>) =>
          setIsFocused(e.currentTarget.matches(":focus-visible")),
        onBlur: () => setIsFocused(false),
        // No autoscroll cursor on a middle press; the release closes.
        onMouseDown: (e: MouseEvent<HTMLElement>) => {
          if (e.button === 1) e.preventDefault();
        },
        onAuxClick: (e: MouseEvent<HTMLElement>) => {
          if (e.button === 1) {
            e.preventDefault();
            close();
          }
        },
      })}
    />
  );
  // One tooltip for the tab and its ×, whose words follow the pointer: the
  // × is inside the tab, so two would show at once.
  const withTooltip = tooltip ? (
    <>
      {drawn}
      <Tooltip
        anchorRef={tabRef}
        content={isOverClose ? closeLabel : tooltip}
        placement="below"
        isEnabled={!isMenuOpen}
      />
    </>
  ) : (
    drawn
  );
  if (actions.length === 0) return withTooltip;
  return (
    <ContextMenu
      label={`${tab.title} actions`}
      menuWidth="auto"
      triggerAs="span"
      triggerXstyle={styles.menuTrigger}
      items={rowMenuItems(actions)}
      onOpenChange={setIsMenuOpen}
      onContextMenuCapture={(e: MouseEvent) => {
        // The browser's own menu event for the Shift+F10 handled above.
        if (
          e.nativeEvent.isTrusted &&
          performance.now() - menuOpenedAt.current < 1000
        ) {
          menuOpenedAt.current = Number.NEGATIVE_INFINITY;
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {withTooltip}
    </ContextMenu>
  );
}
