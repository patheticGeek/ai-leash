import type { PanelEntry } from "../../hooks/useChatStream";

// "1 thought", "3 tools used" — the counts on a group's or turn's label.
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// What an `ActivityGroup` / `WorkSummary` label says it holds.
export function activitySummary(entries: PanelEntry[], indices: number[]) {
  let thoughts = 0;
  let tools = 0;
  let messages = 0;
  for (const i of indices) {
    const entry = entries[i];
    if (entry.kind === "thinking") thoughts++;
    else if (entry.kind === "text") messages++;
    else if (entry.kind === "tool") tools++;
  }
  return [
    thoughts > 0 && plural(thoughts, "thought", "thoughts"),
    tools > 0 && plural(tools, "tool used", "tools used"),
    messages > 0 && plural(messages, "message", "messages"),
  ]
    .filter(Boolean)
    .join(" · ");
}
