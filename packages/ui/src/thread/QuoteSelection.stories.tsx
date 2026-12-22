import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import QuoteSelection, { type QuoteSelectionProps } from "./QuoteSelection";

const LINE = "The guard runs on both the route and the layout.";

function Quotable(props: Omit<QuoteSelectionProps, "root">) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <VStack ref={root} width={480} height={200} vAlign="center">
      <Text>{LINE}</Text>
      <QuoteSelection root={root} {...props} />
    </VStack>
  );
}

const meta = {
  title: "Thread/QuoteSelection",
  component: Quotable,
  args: {
    onQuote: fn(),
    onSideThread: fn(),
    quoteKeys: "r",
    sideThreadKeys: "s",
  },
} satisfies Meta<typeof Quotable>;

export default meta;
type Story = StoryObj<typeof meta>;

// Selecting text brings up the buttons; Quote takes the text and clears the
// selection. (A test DOM lays nothing out, so there the selection's box is
// given one.)
export const Selected: Story = {
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    const doc = canvasElement.ownerDocument;
    const text = canvas.getByText(LINE);
    const range = doc.createRange();
    range.selectNodeContents(text);
    if (range.getClientRects().length === 0) {
      const box = new DOMRect(10, 100, 200, 20);
      range.getClientRects = () => [box] as unknown as DOMRectList;
      range.getBoundingClientRect = () => box;
      const root = text.parentElement as HTMLElement;
      root.getBoundingClientRect = () => new DOMRect(0, 0, 480, 200);
    }
    doc.getSelection()?.removeAllRanges();
    doc.getSelection()?.addRange(range);
    doc.dispatchEvent(new Event("selectionchange"));
    const quote = await waitFor(() =>
      within(doc.body).getByRole("button", { name: /Quote/, hidden: true }),
    );
    await userEvent.click(quote);
    await expect(args.onQuote).toHaveBeenCalledWith(LINE);
    await expect(doc.getSelection()?.isCollapsed ?? true).toBe(true);
  },
};
