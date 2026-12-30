import type { BoardEpic, TaskStatus } from "@ai-leash/core/types";
import type { StatusDot } from "@astryxdesign/core/StatusDot";
import type { Token } from "@astryxdesign/core/Token";
import type { ComponentProps } from "react";

// A column's StatusDot, as the kanban-board template colours them.
export const STATUS_DOT: Record<
  TaskStatus,
  ComponentProps<typeof StatusDot>["variant"]
> = {
  backlog: "neutral",
  todo: "neutral",
  in_progress: "accent",
  review: "warning",
  done: "success",
  unknown: "neutral",
};

type TokenColor = NonNullable<ComponentProps<typeof Token>["color"]>;

// Epics store a hex colour from the palette Rust cycles through for new
// ones (`db/epics.rs`) — the same order `EpicsDialog` offers them in; a
// Token takes a palette name.
export const EPIC_COLORS: { hex: string; token: TokenColor; name: string }[] = [
  { hex: "#f97316", token: "orange", name: "Orange" },
  { hex: "#a855f7", token: "purple", name: "Purple" },
  { hex: "#22c55e", token: "green", name: "Green" },
  { hex: "#3b82f6", token: "blue", name: "Blue" },
  { hex: "#ec4899", token: "pink", name: "Pink" },
  { hex: "#eab308", token: "yellow", name: "Yellow" },
  { hex: "#14b8a6", token: "teal", name: "Teal" },
  { hex: "#ef4444", token: "red", name: "Red" },
];

export function hexTokenColor(hex: string): TokenColor {
  const lower = hex.toLowerCase();
  return EPIC_COLORS.find((c) => c.hex === lower)?.token ?? "gray";
}

export function epicTokenColor(epic: BoardEpic): TokenColor {
  return hexTokenColor(epic.color);
}
