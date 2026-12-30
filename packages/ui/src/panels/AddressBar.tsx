import {
  displayWebAddress,
  parseFileAddress,
  parseWebAddress,
} from "@ai-leash/core/text";
import { Banner } from "@astryxdesign/core/Banner";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const styles = stylex.create({
  row: { width: "100%" },
  // Only the room the buttons leave, however wide the field would like to be:
  // the toolbar's slot grows to what its content asks for.
  address: { width: 0, minWidth: 0 },
});

interface AddressBarProps {
  /** The toolbar's name. */
  label: string;
  /** The web address or file path shown; "" for none yet. */
  url: string;
  /** What the field reads until it's focused; without it, a web address from
   * the site's real name on (see `displayWebAddress`). */
  restingText?: string;
  /** It only shows where the page is. */
  isReadOnly?: boolean;
  onGo: (url: string) => void;
  /** The address entered is a file on this computer, as a `file:` URL. */
  onOpenFile: (fileUrl: string) => void;
  /** Buttons before the address. */
  startContent: ReactNode;
  /** Buttons after the address. */
  endContent: ReactNode;
}

// A browser's toolbar: the address in its box between the tab's buttons.
export function AddressBar({
  label,
  startContent,
  endContent,
  ...address
}: AddressBarProps) {
  // An address that isn't one: said in a row of its own, since the page would
  // cover a message floating under the field.
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Toolbar
        label={label}
        size="sm"
        dividers={["bottom"]}
        // Without the toolbar's "← → to navigate" hint, which would drop onto
        // the page: in the address the arrows move the caret.
        onFocus={(e) => {
          if (e.target instanceof HTMLInputElement) e.preventDefault();
        }}
        startContent={
          <HStack gap={0.5} vAlign="center" xstyle={styles.row}>
            {startContent}
            <StackItem size="fill" xstyle={styles.address}>
              <AddressField
                {...address}
                problem={problem}
                onProblem={setProblem}
              />
            </StackItem>
            {endContent}
          </HStack>
        }
      />
      {problem !== null && (
        <Banner
          role="alert"
          container="section"
          status="error"
          title={problem}
        />
      )}
    </>
  );
}

// The address. At rest it reads `restingText`; with focus it's the whole
// address, selected.
function AddressField({
  url,
  restingText = displayWebAddress(url),
  isReadOnly = false,
  problem,
  onProblem,
  onGo,
  onOpenFile,
}: Pick<
  AddressBarProps,
  "url" | "restingText" | "isReadOnly" | "onGo" | "onOpenFile"
> & {
  problem: string | null;
  onProblem: (problem: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Focus came from the press under way, whose release would drop the
  // selection again.
  const isFocusingPress = useRef(false);
  const isEditing = draft !== null;

  // Each time the tab shows with nothing in it, not only the first. One an
  // agent uses leaves the keyboard where it is, also when the agent is done.
  const isEmpty = url === "";
  const askForAddress = useEffectEvent(() => {
    if (!isReadOnly) inputRef.current?.focus();
  });
  useEffect(() => {
    if (isEmpty) askForAddress();
  }, [isEmpty]);

  // Once the field holds the whole URL. Not on the first letter typed: a
  // window without focus sends no focus event, and that letter would be
  // selected and typed over.
  const isJustFocused = useRef(false);
  useLayoutEffect(() => {
    if (isEditing && isJustFocused.current) inputRef.current?.select();
    isJustFocused.current = false;
  }, [isEditing]);

  function go() {
    if (isReadOnly) return;
    const typed = draft ?? url;
    const fileUrl = parseFileAddress(typed);
    if (fileUrl !== null) {
      onProblem(null);
      onOpenFile(fileUrl);
      return;
    }
    const parsed = parseWebAddress(typed);
    if (!parsed.ok) {
      onProblem(parsed.error);
      return;
    }
    onProblem(null);
    setDraft(parsed.url);
    onGo(parsed.url);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    if (draft === url && problem === null) return;
    e.preventDefault();
    e.stopPropagation();
    onProblem(null);
    setDraft(url);
  }

  return (
    <TextInput
      ref={inputRef}
      label="Address"
      isLabelHidden
      size="sm"
      width="100%"
      placeholder="Enter an address"
      value={draft ?? restingText}
      isReadOnly={isReadOnly}
      autoComplete="off"
      hasSpellCheck={false}
      status={
        problem === null ? undefined : { type: "error", message: problem }
      }
      // The message is in the row under the toolbar; this marks the field.
      statusVariant="tooltip"
      onChange={(text) => {
        setDraft(text);
        onProblem(null);
      }}
      onEnter={go}
      onKeyDown={onKeyDown}
      onFocus={() => {
        if (isEditing) return;
        isJustFocused.current = true;
        setDraft(url);
      }}
      onBlur={() => {
        // What was typed on a new tab has no address to give way to.
        if (isEmpty) return;
        setDraft(null);
        onProblem(null);
      }}
      onMouseDown={() => {
        isFocusingPress.current = document.activeElement !== inputRef.current;
      }}
      onMouseUp={() => {
        const input = inputRef.current;
        const hasSelection = input?.selectionStart !== input?.selectionEnd;
        if (isFocusingPress.current && !hasSelection) input?.select();
        isFocusingPress.current = false;
      }}
    />
  );
}
