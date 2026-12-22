import {
  type QuoteActions,
  type QuoteSelectionProps,
  QuoteSelection as QuoteSelectionView,
} from "@ai-leash/ui/thread";
import { useShortcuts } from "@/hooks/useShortcuts";
import { kbdKeys, SHORTCUTS } from "@/lib/shortcuts";

// The Quote / Side thread buttons over a transcript's selection
// (`@ai-leash/ui/thread`) with the app's shortcuts for them (`R`, `S`, Esc:
// `lib/shortcuts.ts`), bound only while they're up.
export default function QuoteSelection(
  props: Pick<QuoteSelectionProps, "root" | "onQuote" | "onSideThread">,
) {
  return (
    <QuoteSelectionView
      {...props}
      quoteKeys={kbdKeys(SHORTCUTS.quoteSelection.keys)}
      sideThreadKeys={kbdKeys(SHORTCUTS.quoteInSideThread.keys)}
      renderShortcuts={(actions) => <QuoteShortcuts {...actions} />}
    />
  );
}

function QuoteShortcuts({ quote, sideThread, dismiss }: QuoteActions) {
  useShortcuts({
    quoteSelection: quote,
    ...(sideThread ? { quoteInSideThread: sideThread } : {}),
    dismissQuote: dismiss,
  });
  return null;
}
