import { expect, screen, waitFor } from "storybook/test";

interface Keyboard {
  keyboard: (keys: string) => Promise<unknown>;
}

const isSaid = (what: RegExp) =>
  waitFor(() =>
    expect(
      screen.getAllByRole("status").map((said) => said.textContent),
    ).toContainEqual(expect.stringMatching(what)),
  );

// Dragging a focused card by keyboard in a play function. dnd-kit takes a key
// only once it has rendered the one before, and drops it otherwise, so each step
// waits for what a screen reader hears (`dragAnnouncements`), not for a while:
// a slow machine needs longer than any fixed time.
export function keyboardDrag(userEvent: Keyboard) {
  return {
    // `at`: what's said of the card's own place.
    lift: async (at: RegExp) => {
      await userEvent.keyboard(" ");
      await isSaid(at);
      // The arrows' listener is added in a timeout of its own.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    // `at`: what's said of the place the key moves the card to.
    move: async (key: string, at: RegExp) => {
      await userEvent.keyboard(`{${key}}`);
      await isSaid(at);
    },
  };
}
