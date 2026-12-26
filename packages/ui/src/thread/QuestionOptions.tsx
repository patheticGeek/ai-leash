import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Text } from "@astryxdesign/core/Text";
import { focusVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Circle, CircleDot, Square, SquareCheck } from "lucide-react";
import { type Ref, useContext, useImperativeHandle, useRef } from "react";
import { rowFocusStyles, useRowList } from "../primitives";
import type { ElicitationChoice } from "./elicitationForm";
import { TouchPromptsContext } from "./promptContext";
import { optionKey, stepPromptIndex } from "./promptKeys";

const styles = stylex.create({
  // The body scrolls and clips, so the ring sits inside the row.
  row: { outlineOffset: `calc(-1 * ${focusVars["--focus-outline-width"]})` },
  // A phone's row, with one line and with a second.
  touchRow: {
    minHeight: `calc(${spacingVars["--spacing-12"]} + ${spacingVars["--spacing-2"]})`,
    gap: spacingVars["--spacing-3"],
  },
  touchTallRow: {
    minHeight: `calc(${spacingVars["--spacing-12"]} + ${spacingVars["--spacing-6"]})`,
  },
  text: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
});

export interface QuestionOptionsHandle {
  focusOption: (index: number) => void;
  hasFocus: () => boolean;
}

export interface QuestionOptionsProps {
  // Names the list: the question.
  label: string;
  choices: readonly ElicitationChoice[];
  isMultiple: boolean;
  // By position.
  picked: readonly number[];
  // Picks a one-of choice; ticks or unticks a several-of one.
  onPick: (index: number) => void;
  onFocusOption?: (index: number) => void;
  handleRef?: Ref<QuestionOptionsHandle>;
}

// Agent-written text in full: wrapped, its line breaks kept. A plain string
// would be cut to one line by the row.
function RowText({ children }: { children: string }) {
  return (
    <Text type="inherit" color="inherit" xstyle={styles.text}>
      {children}
    </Text>
  );
}

// A question's options, one tab stop with the arrows inside: they move the
// pick of a one-of question, as a radio group's do, and only the focus of a
// several-of one, whose rows Space ticks. Enter and the number keys are the
// prompt's (`PromptCard`), so its wait before it takes them holds here too.
export default function QuestionOptions({
  label,
  choices,
  isMultiple,
  picked,
  onPick,
  onFocusOption,
  handleRef,
}: QuestionOptionsProps) {
  const isTouch = useContext(TouchPromptsContext);
  const rootRef = useRef<HTMLDivElement>(null);
  const { listProps, getRowProps, focusRow } = useRowList({
    // By position: an agent's values can repeat.
    ids: choices.map((_, i) => String(i)),
    selectedId: isMultiple || picked.length === 0 ? null : String(picked[0]),
    selection: "selected",
    isEnterActivation: false,
    hasTypeahead: false,
    onActivate: (id) => onPick(Number(id)),
    onNavigate: (e, id) => {
      if (isMultiple) return undefined;
      const next = nextOption(e.key, Number(id), choices.length);
      if (next === null) return undefined;
      onPick(next);
      return String(next);
    },
  });
  useImperativeHandle(handleRef, () => ({
    focusOption: (index) => focusRow(String(index)),
    hasFocus: () =>
      rootRef.current?.contains(rootRef.current.ownerDocument.activeElement) ??
      false,
  }));
  return (
    <VStack ref={rootRef}>
      <VStack
        {...listProps}
        aria-label={label}
        aria-multiselectable={isMultiple || undefined}
        gap={0.5}
      >
        {choices.map((choice, i) => {
          const isPicked = picked.includes(i);
          const key = isTouch ? null : optionKey(i);
          return (
            <Item
              // biome-ignore lint/suspicious/noArrayIndexKey: options have no id, and a form's never change
              key={i}
              {...getRowProps(String(i), {
                label: choice.title,
                posInSet: i + 1,
                setSize: choices.length,
              })}
              // The fill is the one pick; what's ticked has its box.
              isSelected={!isMultiple && isPicked}
              aria-checked={isMultiple ? isPicked : undefined}
              density={isTouch ? "spacious" : "compact"}
              align="first-line"
              startContent={
                isTouch ? (
                  <Icon
                    icon={
                      isMultiple
                        ? isPicked
                          ? SquareCheck
                          : Square
                        : isPicked
                          ? CircleDot
                          : Circle
                    }
                    size="lg"
                    color={isPicked ? "primary" : "secondary"}
                  />
                ) : (
                  (key || isMultiple) && (
                    <HStack gap={2} align="center">
                      {key && <Kbd keys={key} />}
                      {isMultiple && (
                        <Icon
                          icon={isPicked ? SquareCheck : Square}
                          size="sm"
                          color={isPicked ? "primary" : "secondary"}
                        />
                      )}
                    </HStack>
                  )
                )
              }
              label={<RowText>{choice.title}</RowText>}
              description={
                choice.description && <RowText>{choice.description}</RowText>
              }
              onClick={() => onPick(i)}
              onFocus={() => onFocusOption?.(i)}
              xstyle={[
                rowFocusStyles.ring,
                styles.row,
                isTouch && styles.touchRow,
                isTouch && !!choice.description && styles.touchTallRow,
              ]}
            />
          );
        })}
      </VStack>
    </VStack>
  );
}

// Where a key moves the pick to, round both ends.
function nextOption(key: string, at: number, count: number): number | null {
  if (key === "ArrowDown") return stepPromptIndex(at, count, 1);
  if (key === "ArrowUp") return stepPromptIndex(at, count, -1);
  if (key === "Home" || key === "PageUp") return 0;
  if (key === "End" || key === "PageDown") return count - 1;
  return null;
}
