import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useEffect, useRef } from "react";

const FADE = spacingVars["--spacing-4"];

const styles = stylex.create({
  bar: { minHeight: spacingVars["--spacing-10"] },
  // The note gives way first, then truncates; the controls never do.
  note: { minWidth: 0, flexShrink: 1000, flexGrow: 1 },
  controls: { minWidth: 0, flexShrink: 1 },
  // The scenes scroll sideways where they don't all fit, fading out at the
  // ends. No scrollbar: Previous and Next are right beside it.
  scenes: {
    minWidth: 0,
    overflowX: "auto",
    scrollbarWidth: "none",
    paddingInline: FADE,
    maskImage: `linear-gradient(to right, transparent, black ${FADE}, black calc(100% - ${FADE}), transparent)`,
  },
  allScenes: { flexShrink: 0, width: "max-content", maxWidth: "none" },
});

export interface DemoSceneOption {
  id: string;
  title: string;
}

export interface SceneSwitcherProps {
  scenes: readonly DemoSceneOption[];
  sceneId: string;
  onSceneChange: (id: string) => void;
  // What this page is, in a few words, at its start.
  note: string;
  // On a phone: the scene's name in place of the note and the list of scenes.
  isCompact?: boolean;
  // Left out: no Play / Pause (a visitor who asked for less motion, where
  // nothing plays).
  isPlaying?: boolean;
  onPlayingChange?: (isPlaying: boolean) => void;
}

// The web demo's one strip of chrome, above the workspace: what this is, the
// scenes, and stepping or pausing them. Previous and Next wrap around.
export function SceneSwitcher({
  scenes,
  sceneId,
  onSceneChange,
  note,
  isCompact = false,
  isPlaying = false,
  onPlayingChange,
}: SceneSwitcherProps) {
  const at = scenes.findIndex((s) => s.id === sceneId);
  const step = (delta: number) => {
    const next = scenes[(at + delta + scenes.length) % scenes.length];
    if (next) onSceneChange(next.id);
  };
  // The current one in the middle of the row. Not `scrollIntoView`, which would
  // also scroll a page around this one.
  const rowRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sceneId is a trigger-only dep: another scene is the checked one
  useEffect(() => {
    const row = rowRef.current;
    const current = row?.querySelector('[aria-checked="true"]');
    if (!row || !current) return;
    const { left, width } = current.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    row.scrollBy({ left: left + width / 2 - (box.left + box.width / 2) });
  }, [sceneId, isCompact]);
  const playLabel = isPlaying ? "Pause" : "Play";
  return (
    <HStack
      role="group"
      aria-label="Demo scenes"
      vAlign="center"
      gap={2}
      paddingInline={3}
      xstyle={styles.bar}
    >
      <Text
        type="supporting"
        color="secondary"
        maxLines={1}
        xstyle={styles.note}
      >
        {isCompact ? scenes[at]?.title : note}
      </Text>
      <StackItem xstyle={styles.controls}>
        <HStack vAlign="center" gap={1}>
          {onPlayingChange && (
            <IconButton
              variant="ghost"
              size="sm"
              label={playLabel}
              tooltip={playLabel}
              icon={<Icon icon={isPlaying ? Pause : Play} size="sm" />}
              onClick={() => onPlayingChange(!isPlaying)}
            />
          )}
          <IconButton
            variant="ghost"
            size="sm"
            label="Previous scene"
            tooltip="Previous scene"
            icon={<Icon icon={ChevronLeft} size="sm" />}
            onClick={() => step(-1)}
          />
          {!isCompact && (
            <HStack ref={rowRef} xstyle={styles.scenes}>
              <SegmentedControl
                xstyle={styles.allScenes}
                label="Scene"
                size="sm"
                value={sceneId}
                onChange={onSceneChange}
              >
                {scenes.map((s) => (
                  <SegmentedControlItem
                    key={s.id}
                    value={s.id}
                    label={s.title}
                  />
                ))}
              </SegmentedControl>
            </HStack>
          )}
          <IconButton
            variant="ghost"
            size="sm"
            label="Next scene"
            tooltip="Next scene"
            icon={<Icon icon={ChevronRight} size="sm" />}
            onClick={() => step(1)}
          />
        </HStack>
      </StackItem>
    </HStack>
  );
}
