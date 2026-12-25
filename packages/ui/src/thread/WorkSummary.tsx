import { formatDuration } from "@ai-leash/core/text";
import type { PanelEntry } from "@ai-leash/core/transcript";
import { ChatToolCalls } from "@astryxdesign/core/Chat";
import { Icon } from "@astryxdesign/core/Icon";
import {
  type DefinedTheme,
  defineTheme,
  Theme,
  ThemeContext,
  useTheme,
} from "@astryxdesign/core/theme";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { History } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { defaultThemeSlug, themes } from "../astryx-themes";
import { activitySummary } from "./activitySummary";
import { turnInset } from "./turnInset";
import { transcriptToolRows } from "./useTranscriptKeys";

const styles = stylex.create({
  // The row's detail is indented past its status icon to its name; the
  // steps inside then take the turn's own inset (`turnInset`) on top. Pull
  // the steps back by that inset and by --spacing-3 more, so their icons
  // (and the text of any reply inside) sit about half the label's indent in
  // from the turn edge: still nested, without a deep step. The phone's
  // theme takes the inset off (`--turn-inset`), so it isn't pulled back there.
  steps: {
    marginInlineStart: `calc(-1 * (var(--turn-inset, ${spacingVars["--spacing-4"]}) + ${spacingVars["--spacing-3"]}))`,
    width: `calc(100% + var(--turn-inset, ${spacingVars["--spacing-4"]}) + ${spacingVars["--spacing-3"]})`,
  },
});

// `ChatToolCalls` has no prop for a row's icon, only the theme's own for each
// status: a nested Theme swaps the tick for a "looking back" clock, so the
// fold doesn't read as one more finished tool call. It's made from the theme
// around it, once for each: the phone's has its own sizes.
const earlierStepsThemes = new Map<DefinedTheme, DefinedTheme>();
function earlierStepsTheme(base: DefinedTheme): DefinedTheme {
  let theme = earlierStepsThemes.get(base);
  if (!theme) {
    theme = defineTheme({
      name: `${base.name}-earlier-steps`,
      extends: base,
      icons: { success: <Icon icon={History} size="xsm" color="secondary" /> },
    });
    earlierStepsThemes.set(base, theme);
  }
  return theme;
}

interface WorkSummaryProps {
  /** The turn's work: before its final reply, or so far while it runs. */
  steps: PanelEntry[];
  /** The index in the transcript's `entries` of its first step. */
  firstIndex: number;
  /** How long the turn took, if known (older history may not have it). */
  turnDuration: number | undefined;
  /**
   * The turn's figures (`usageFigures.turnFigures`), when it has no closing
   * reply to show them in its footer: added after the activity summary.
   */
  figures?: string[];
  /** The turn is still going: "Earlier steps", as nothing's final yet. */
  isRunning?: boolean;
  /** Opens or folds the row whenever it changes; left out, only its reader does. */
  isOpen?: boolean;
  /**
   * Called with `firstIndex` when the row opens, and when it folds or goes
   * away. Keep it stable.
   */
  onOpenChange?: (firstIndex: number, isOpen: boolean) => void;
  /** Renders the work itself once expanded, grouped as usual. */
  children: ReactNode;
}

// `ChatToolCalls` reports nothing when a lone row opens, but only mounts its
// detail then, so this sits in it. A layout effect: what moves into the opened
// row does so before it's painted.
function OpenReporter({
  firstIndex,
  onOpenChange,
}: Required<Pick<WorkSummaryProps, "firstIndex" | "onOpenChange">>) {
  useLayoutEffect(() => {
    onOpenChange(firstIndex, true);
    return () => onOpenChange(firstIndex, false);
  }, [firstIndex, onOpenChange]);
  return null;
}

// A finished turn's thinking, tool calls and intermediate text, folded into
// one "Worked for <time> · 1 thought · 4 tools used · 2 messages"
// `ChatToolCalls` row so the transcript shows just the user's message and
// the reply's closing text (its summary/result). A turn with no closing
// reply adds its figures to the row ("· $0.42 · 1 permission denial"),
// since there's no footer for them. A running turn's row is "Earlier steps",
// over what the agent is up to, and turns into this one when it ends. Its detail is the work itself, grouped as it was
// while running (`ActivityGroup`s and intermediate replies). The row owns
// its open state; its parent keys it on the work's first index, which
// stays stable as long as `entries` only ever grows (it does).
export default function WorkSummary({
  steps,
  firstIndex,
  turnDuration,
  figures = [],
  isRunning = false,
  isOpen,
  onOpenChange,
  children,
}: WorkSummaryProps) {
  const { mode } = useTheme();
  const appTheme = useContext(ThemeContext)?.theme ?? themes[defaultThemeSlug];
  const ref = useRef<HTMLDivElement>(null);
  // `ChatToolCalls` keeps a lone row's open state to itself, so this presses
  // the row.
  useEffect(() => {
    if (isOpen === undefined) return;
    const row = ref.current?.querySelector<HTMLElement>("[aria-expanded]");
    if (row && (row.getAttribute("aria-expanded") === "true") !== isOpen) {
      row.click();
    }
  }, [isOpen]);
  const summary = [activitySummary(steps), ...figures]
    .filter(Boolean)
    .join(" · ");
  // The same Theme element either way, so an open row stays open when the turn
  // ends. The steps inside keep the app's own icons.
  return (
    <Theme
      theme={isRunning ? earlierStepsTheme(appTheme) : appTheme}
      mode={mode}
    >
      <ChatToolCalls
        ref={ref}
        {...transcriptToolRows}
        xstyle={[turnInset.inset, turnInset.fullWidth, turnInset.row]}
        calls={[
          {
            key: `work-${firstIndex}`,
            name: isRunning
              ? "Earlier steps"
              : turnDuration !== undefined
                ? `Worked for ${formatDuration(turnDuration)}`
                : "Worked",
            target: summary || undefined,
            status: "complete",
            resultDetail: (
              <VStack gap={2} xstyle={styles.steps}>
                {onOpenChange && (
                  <OpenReporter
                    firstIndex={firstIndex}
                    onOpenChange={onOpenChange}
                  />
                )}
                <Theme theme={appTheme} mode={mode}>
                  {children}
                </Theme>
              </VStack>
            ),
          },
        ]}
      />
    </Theme>
  );
}
