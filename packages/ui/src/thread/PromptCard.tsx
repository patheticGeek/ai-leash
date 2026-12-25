import { formatDuration } from "@ai-leash/core/text";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { useAnnounce } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Kbd } from "@astryxdesign/core/Kbd";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useUiHost } from "../host";
import { MetaText } from "../primitives";
import { PromptArmedContext, TouchPromptsContext } from "./promptContext";
import {
  isInPromptScope,
  isLayerOpen,
  isOnOpenThreadRow,
  isPointerFocus,
  isTypingIn,
  registerPromptCard,
  trackPlace,
} from "./promptFocus";
import {
  type PromptKeyAction,
  promptKeyAction,
  promptKeyTarget,
} from "./promptKeys";

// How long a fresh prompt ignores Enter and the number keys. The prompt
// takes the message box's place, so an Enter meant for the message the user
// was typing could otherwise answer a request they haven't read. Escape (the
// safe answer) and stepping work at once.
const ARM_DELAY_MS = 400;

const styles = stylex.create({
  card: {
    // Only ever focused from code (tabIndex -1), to take the prompt's keys;
    // the amber icon and label already mark it as waiting on you.
    outlineStyle: "none",
  },
  heading: { color: colorVars["--color-text-warning"] },
  // On the phone, where it's in the message box's place: that one's corners.
  touchCard: { borderRadius: spacingVars["--spacing-6"] },
  // Two buttons are equally wide, more go two by two.
  touchButton: {
    flexGrow: 1,
    flexBasis: `calc(50% - ${spacingVars["--spacing-2"]})`,
  },
  headerEnd: { flexShrink: 0 },
  // A `Kbd` inside a `Button` (`endContent`). Kbd paints its own light text
  // on a light-tinted key, which vanishes on a `primary` button's light
  // fill; this re-points its tokens at the button's own foreground, dimmed,
  // so the key reads on every variant.
  buttonKbd: {
    // The theme draws keys as ghost boxes (transparent, thin
    // `--color-border-emphasized` border, `--color-text-secondary` text);
    // inside a button both follow the button's own foreground instead.
    "--color-text-primary": "currentColor",
    "--color-text-secondary": "currentColor",
    "--color-neutral": "color-mix(in srgb, currentColor 14%, transparent)",
    "--color-border-emphasized":
      "color-mix(in srgb, currentColor 35%, transparent)",
    opacity: 0.75,
  },
});

// A key hint for a prompt's button, readable on its variant. `keys` is what
// Astryx's `Kbd` takes ("enter", "escape", "r"); an app that draws modifiers
// as symbols converts them first.
export function ButtonKbd({ keys }: { keys: string }) {
  return <Kbd keys={keys} xstyle={styles.buttonKbd} />;
}

// One of a prompt's actions, with its key. Under `TouchPromptsContext` it's
// sized for a finger, shows no key, and waits for the prompt to arm like the
// keys do: a takeover can come up right under a tap meant for something else.
export function PromptButton({
  keys,
  tooltip,
  isDisabled = false,
  ...props
}: {
  variant: "primary" | "secondary" | "ghost";
  label: string;
  onClick: () => void;
  tooltip?: string;
  keys?: string;
  isDisabled?: boolean;
}) {
  const isTouch = useContext(TouchPromptsContext);
  const isArmed = useContext(PromptArmedContext);
  return isTouch ? (
    <Button
      {...props}
      size="lg"
      isDisabled={isDisabled || !isArmed}
      xstyle={styles.touchButton}
    />
  ) : (
    <Button
      {...props}
      size="sm"
      isDisabled={isDisabled}
      tooltip={tooltip}
      endContent={keys && <ButtonKbd keys={keys} />}
    />
  );
}

// When each prompt was first on screen, for the header's "waiting" time —
// kept across re-mounts (stepping away and back, a form's next question).
const firstSeen = new Map<string, number>();
const FIRST_SEEN_LIMIT = 200;
function firstSeenAt(id: string, now: number): number {
  const known = firstSeen.get(id);
  if (known !== undefined) return known;
  firstSeen.set(id, now);
  if (firstSeen.size > FIRST_SEEN_LIMIT) {
    const oldest = firstSeen.keys().next().value;
    if (oldest !== undefined) firstSeen.delete(oldest);
  }
  return now;
}

export interface PromptQueue {
  // 0-based position of the prompt on screen.
  index: number;
  count: number;
  onStep: (delta: 1 | -1) => void;
}

// Focus is somewhere the user types, outside this card.
function isTypingElsewhere(card: HTMLElement): boolean {
  const active = card.ownerDocument.activeElement;
  if (!active || active === card.ownerDocument.body) return false;
  if (card.contains(active)) return false;
  return isTypingIn(active);
}

// What a permission ask or an agent's question looks like: it takes the
// composer's place as one compact card (`Card elevation=low`) with a thin
// amber leading edge for "needs you". One small header line — amber icon and
// a short label ("Wants to run a command"), a muted detail, then "1 of N"
// stepping, how long it's been waiting and `headerEnd` at the end — then the
// content, then one row of small buttons, primary first, each with its key
// (`ButtonKbd`). The composer swaps it in.
//
// It owns the prompt keyboard (`promptKeys.ts`). The keys it shows work
// anywhere in its own thread (`promptScopeProps`) — a click on a message moves
// focus out of the card, and they mustn't die with that — except while typing,
// with a dialog or menu open, or on a control reached by keyboard that takes
// the key itself. Outside the thread (the side panel's Files, the nav panel,
// Settings) they do nothing. When a prompt appears (a new `promptId`) the card
// focuses itself if the user is in its thread or just opened it, never from
// somewhere else, and says what it's asking through the live region.
export default function PromptCard({
  promptId,
  icon,
  heading,
  detail,
  headerEnd,
  children,
  actions,
  label,
  announcement,
  queue,
  optionCount,
  onKeyAction,
  onMove,
}: {
  // Changes when a different request is on screen: re-focus, re-announce,
  // re-arm.
  promptId: string;
  icon: LucideIcon;
  // The header's short label: what the agent wants, in a few words.
  heading: string;
  // Muted, after the label: who's asking, "Question 2 of 3".
  detail?: string;
  // At the header's end, e.g. a dismiss button.
  headerEnd?: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
  label: string;
  // Read out when the prompt appears.
  announcement: string;
  queue?: PromptQueue;
  // How many numbered options the number keys pick from.
  optionCount: number;
  onKeyAction: (
    action: Exclude<PromptKeyAction, { type: "previous" | "next" | "move" }>,
  ) => void;
  // ↑/↓ inside the card, for a question with choices.
  onMove?: (delta: 1 | -1) => void;
}) {
  const isTouch = useContext(TouchPromptsContext);
  const cardRef = useRef<HTMLDivElement>(null);
  const announce = useAnnounce({ hasReplace: true });

  const [armedId, setArmedId] = useState<string | null>(null);
  const isArmed = armedId === promptId;
  useEffect(() => {
    const timer = setTimeout(() => setArmedId(promptId), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, [promptId]);

  const { now } = useUiHost();
  // How long this request has been waiting, ticking each second.
  const [clock, setClock] = useState<{
    id: string;
    since: number;
    now: number;
  } | null>(null);
  useEffect(() => {
    const since = firstSeenAt(promptId, now());
    const tick = () => setClock({ id: promptId, since, now: now() });
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [promptId, now]);
  const waited =
    clock?.id === promptId
      ? formatDuration((clock.now - clock.since) / 1000)
      : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: promptId is a trigger-only dep — a new request on screen is announced again
  useEffect(() => {
    announce(announcement);
  }, [promptId, announcement, announce]);

  // Focus goes to the card itself even from one of its own buttons: the one
  // that answered the last request would otherwise take Enter for this one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: promptId is a trigger-only dep — a new request on screen is focused again
  useEffect(() => {
    const card = cardRef.current;
    if (!card || isTypingElsewhere(card)) return;
    if (!isInPromptScope(card) && !isOnOpenThreadRow(card.ownerDocument)) {
      return;
    }
    card.focus({ preventScroll: true });
  }, [promptId]);

  // What a mouse click last focused, while it still has focus.
  const clickedRef = useRef<EventTarget | null>(null);

  function onKey(e: KeyboardEvent, isInside: boolean) {
    const action = promptKeyAction(e, {
      target:
        e.target === clickedRef.current ? null : promptKeyTarget(e.target),
      optionCount,
      queueLength: queue?.count ?? 1,
      canMove: isInside && onMove !== undefined,
    });
    if (!action) return;
    if (action.type === "move") {
      e.preventDefault();
      onMove?.(action.delta);
      return;
    }
    if (action.type === "previous" || action.type === "next") {
      e.preventDefault();
      queue?.onStep(action.type === "next" ? 1 : -1);
      return;
    }
    // Still swallowed before it arms, so an early Enter does nothing at all.
    e.preventDefault();
    if (action.type !== "refuse" && !isArmed) return;
    onKeyAction(action);
  }

  const onKeyRef = useRef(onKey);
  useLayoutEffect(() => {
    onKeyRef.current = onKey;
  });

  // Keys pressed outside the card.
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const doc = card.ownerDocument;
    trackPlace(doc);
    const unregister = registerPromptCard(card);
    // Read before anything handles the key: an Escape that closes a menu
    // mustn't go on to refuse the request.
    let isBlocked = false;
    const isOutside = (e: KeyboardEvent) =>
      !(e.target instanceof Node && card.contains(e.target));
    const onCapture = (e: KeyboardEvent) => {
      isBlocked =
        isTypingIn(e.target) || isLayerOpen(doc) || !isInPromptScope(card);
      // Ahead of the message or row a click left focus on, which would take
      // Enter for itself.
      if (
        !isBlocked &&
        e.key === "Enter" &&
        isOutside(e) &&
        e.target === clickedRef.current
      ) {
        onKeyRef.current(e, false);
      }
    };
    const onBubble = (e: KeyboardEvent) => {
      if (!isBlocked && isOutside(e)) onKeyRef.current(e, false);
    };
    const onFocusIn = (e: FocusEvent) => {
      clickedRef.current = isPointerFocus(e.target) ? e.target : null;
    };
    doc.addEventListener("focusin", onFocusIn);
    doc.addEventListener("keydown", onCapture, true);
    doc.addEventListener("keydown", onBubble);
    return () => {
      unregister();
      doc.removeEventListener("focusin", onFocusIn);
      doc.removeEventListener("keydown", onCapture, true);
      doc.removeEventListener("keydown", onBubble);
    };
  }, []);

  return (
    <Card
      ref={cardRef}
      elevation="low"
      padding={isTouch ? 4 : 3}
      role="region"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => onKey(e.nativeEvent, true)}
      xstyle={[styles.card, isTouch && styles.touchCard]}
    >
      <VStack gap={isTouch ? 3 : 2}>
        {isTouch ? (
          <TouchHeader
            icon={icon}
            heading={heading}
            detail={[detail, waited && `Waiting ${waited}`]
              .filter(Boolean)
              .join(" · ")}
            queue={queue}
            headerEnd={headerEnd}
          />
        ) : (
          <HStack gap={2} align="center" justify="between">
            {/* The heading and detail give way (truncate); the queue and the
              waiting time keep their width on one line. */}
            <StackItem size="fill">
              <HStack gap={2} align="center">
                <Icon icon={icon} size="xsm" color="warning" />
                <Text size="sm" maxLines={1} xstyle={styles.heading}>
                  {heading}
                </Text>
                {detail && (
                  <Text size="sm" color="secondary" maxLines={1}>
                    {detail}
                  </Text>
                )}
              </HStack>
            </StackItem>
            <HStack gap={1} align="center" xstyle={styles.headerEnd}>
              {queue && queue.count > 1 && (
                <>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Previous request"
                    tooltip="Previous request ([)"
                    icon={<ChevronLeft size={14} />}
                    onClick={() => queue.onStep(-1)}
                  />
                  <MetaText type="body" size="xsm" color="secondary">
                    {`${queue.index + 1} of ${queue.count}`}
                  </MetaText>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Next request"
                    tooltip="Next request (])"
                    icon={<ChevronRight size={14} />}
                    onClick={() => queue.onStep(1)}
                  />
                </>
              )}
              {waited && (
                <MetaText type="body" size="xsm" color="secondary">
                  {waited}
                </MetaText>
              )}
              {headerEnd}
            </HStack>
          </HStack>
        )}
        {children}
        <HStack gap={2} align="center" wrap="wrap">
          <PromptArmedContext value={isArmed}>{actions}</PromptArmedContext>
        </HStack>
      </VStack>
    </Card>
  );
}

// The header for a finger: what's asked at reading size, the rest under it, and
// one button to go through the others.
function TouchHeader({
  icon,
  heading,
  detail,
  queue,
  headerEnd,
}: {
  icon: LucideIcon;
  heading: string;
  detail: string;
  queue: PromptQueue | undefined;
  headerEnd: ReactNode;
}) {
  return (
    <HStack gap={3} align="center">
      <Icon icon={icon} size="lg" color="warning" />
      <StackItem size="fill">
        <VStack>
          <Text weight="medium" maxLines={1}>
            {heading}
          </Text>
          {detail && (
            <Text
              type="supporting"
              color="secondary"
              maxLines={1}
              hasTabularNumbers
            >
              {detail}
            </Text>
          )}
        </VStack>
      </StackItem>
      {queue && queue.count > 1 && (
        <Button
          variant="ghost"
          size="lg"
          label="Next request"
          endContent={<Icon icon={ChevronRight} size="md" />}
          onClick={() => queue.onStep(1)}
          xstyle={styles.headerEnd}
        >
          <MetaText color="secondary">
            {`${queue.index + 1} of ${queue.count}`}
          </MetaText>
        </Button>
      )}
      {headerEnd}
    </HStack>
  );
}
