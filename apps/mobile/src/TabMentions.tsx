import { type NamedTerminal, terminalNamed } from "@ai-leash/core/text";
import type { ResolveTabMentionProps } from "@ai-leash/ui/thread";
import { createContext, type ReactNode, useContext } from "react";
import type { ComputerHost } from "./link/computerHosts";
import { useTerminalSources } from "./useMentionLookup";

interface Scope {
  computer: ComputerHost;
  /** Whose background terminals they are: a sub-agent's are its thread's. */
  threadId: string;
  /** Opens a terminal's screen; undefined where this phone can't. */
  open: (terminal: NamedTerminal) => (() => void) | undefined;
}

const ScopeContext = createContext<Scope | null>(null);

/** What a thread's terminal mentions are looked up in and lead to. */
export function TabMentionScope({
  children,
  ...scope
}: Scope & { children: ReactNode }) {
  return (
    <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>
  );
}

/** The transcript's lookup of a mentioned terminal
 * (`ThreadSurface.ResolveTabMention`). The computer's Browser tabs aren't on
 * the phone, so their chips only name them. */
export function ResolveTabMention(props: ResolveTabMentionProps) {
  const scope = useContext(ScopeContext);
  return scope && props.mention.tab === "terminal" ? (
    <ResolveTerminal {...props} scope={scope} />
  ) : (
    props.children({ isGone: false })
  );
}

function ResolveTerminal({
  mention,
  children,
  scope: { computer, threadId, open },
}: ResolveTabMentionProps & { scope: Scope }) {
  const sources = useTerminalSources(computer, {
    isNeeded: true,
    threadId,
    checkout: { threadId },
  });
  const found = terminalNamed(sources, mention.handle);
  return children({
    isGone: found === null,
    onOpen: found ? open(found) : undefined,
  });
}
