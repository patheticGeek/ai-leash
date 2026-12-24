import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Activity, MoveDiagonal2, Trash2, X } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { JsonViewer } from "../primitives/json-viewer";
import { floatingLayer } from "../primitives/overlayWatch";
import { PanelEmptyState } from "./PanelStates";

const ALL_THREADS = "__all__";

const styles = stylex.create({
  // Above everything in the app's own stacking order; Astryx popovers and
  // menus open in the top layer, so they still paint over it.
  frame: { position: "fixed", zIndex: 999 },
  place: (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
  }),
  dragHandle: {
    cursor: { default: "grab", ":active": "grabbing" },
    userSelect: "none",
  },
  resizeHandle: {
    position: "absolute",
    insetInlineEnd: 0,
    insetBlockEnd: 0,
    cursor: "nwse-resize",
  },
  // Takes the room left under the header and filter, and scrolls in it.
  body: {
    flexGrow: 1,
    minHeight: 0,
  },
  payload: {
    overflowX: "auto",
  },
});

export interface DebugEvent {
  id: number;
  // The thread it belongs to.
  threadId: string;
  direction: "received" | "sent";
  event: string;
  payload: unknown;
  receivedAt: number;
}

export interface DebugEventsPanelProps {
  // Oldest first.
  events: readonly DebugEvent[];
  // Thread titles by id; a thread without one shows the start of its id.
  titles: Readonly<Record<string, string | null | undefined>>;
  activeThreadId: string | null;
  // Where it floats over the app, in px.
  frame: { x: number; y: number; width: number; height: number };
  onClear: () => void;
  onClose: () => void;
  onDragStart: (e: MouseEvent) => void;
  onResizeStart: (e: MouseEvent) => void;
}

// The devtools-style global ACP event inspector, floating over the app:
// every event given to it, filterable to one thread. It holds only the
// filter, so closing and reopening it never loses anything.
//
// Built like the side panel's record lists: a compact `List` of events (each
// an inspectable payload, not a row to pick), and the shared compact empty
// state when there are none.
export function DebugEventsPanel({
  events,
  titles,
  activeThreadId,
  frame,
  onClear,
  onClose,
  onDragStart,
  onResizeStart,
}: DebugEventsPanelProps) {
  const [filter, setFilter] = useState<string>(ALL_THREADS);
  const threadIds = [...new Set(events.map((e) => e.threadId))];
  const filtered =
    filter === ALL_THREADS
      ? events
      : events.filter((e) => e.threadId === filter);

  function labelFor(id: string) {
    const base = titles[id] ?? `${id.slice(0, 8)}…`;
    return id === activeThreadId ? `${base} (active)` : base;
  }

  return (
    <VStack
      {...floatingLayer}
      xstyle={[
        styles.frame,
        styles.place(frame.x, frame.y, frame.width, frame.height),
      ]}
    >
      <Card padding={0} elevation="high" height="100%">
        <VStack height="100%">
          <HStack padding={3} gap={2} vAlign="center" justify="between">
            {/* Mouse-only drag affordance — the panel is still fully usable (open/close/
              filter/clear) without ever moving it, so there's no keyboard
              equivalent to wire up here. */}
            <VStack
              gap={0.5}
              xstyle={styles.dragHandle}
              onMouseDown={onDragStart}
            >
              <Text type="label">ACP Events</Text>
              <Text type="supporting" color="secondary">
                Live only, app-wide — cleared when debug mode is turned off.
              </Text>
            </VStack>
            <HStack gap={1} vAlign="center">
              <IconButton
                variant="ghost"
                size="sm"
                label="Clear events"
                tooltip="Clear events"
                icon={<Icon icon={Trash2} size="sm" />}
                onClick={onClear}
              />
              <IconButton
                variant="ghost"
                size="sm"
                label="Close panel"
                tooltip="Close panel"
                icon={<Icon icon={X} size="sm" />}
                onClick={onClose}
              />
            </HStack>
          </HStack>
          <Divider />
          <VStack padding={3}>
            {/* Astryx opens its option list in the top layer, so it paints
              above this fixed panel without a
              z-index of its own. */}
            <Selector
              label="Thread"
              isLabelHidden
              size="sm"
              width="100%"
              value={filter}
              onChange={setFilter}
              options={[
                { value: ALL_THREADS, label: "All threads" },
                ...threadIds.map((id) => ({
                  value: id,
                  label: labelFor(id),
                })),
              ]}
            />
          </VStack>
          <Divider />
          <VStack isScrollable xstyle={styles.body}>
            {filtered.length === 0 ? (
              <PanelEmptyState
                icon={Activity}
                title="No ACP events yet"
                description="Events sent to and received from ACP agents show up here as they happen."
              />
            ) : (
              <DebugEventsList events={filtered} />
            )}
          </VStack>
        </VStack>
        {/* Mouse-only resize affordance, same reasoning as the drag handle above —
          the panel's default size is always usable without it. */}
        <VStack
          padding={1}
          xstyle={styles.resizeHandle}
          onMouseDown={onResizeStart}
        >
          <Icon icon={MoveDiagonal2} size="sm" color="secondary" />
        </VStack>
      </Card>
    </VStack>
  );
}

function DebugEventsList({ events }: { events: readonly DebugEvent[] }) {
  return (
    <List density="compact" hasDividers edge="padded">
      {events.map((item) => {
        const received = item.direction === "received";
        return (
          <ListItem
            key={item.id}
            align="first-line"
            startContent={
              <StatusDot
                variant={received ? "accent" : "warning"}
                label={item.direction}
                tooltip={item.direction}
              />
            }
            label={item.event}
            description={
              <VStack gap={1}>
                <Text type="supporting" color="secondary" maxLines={1}>
                  {item.direction} · thread {item.threadId}
                </Text>
                <VStack xstyle={styles.payload}>
                  <JsonViewer data={item.payload} defaultCollapseDepth={1} />
                </VStack>
              </VStack>
            }
            endContent={
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {new Date(item.receivedAt).toLocaleTimeString()}
              </Text>
            }
          />
        );
      })}
    </List>
  );
}
