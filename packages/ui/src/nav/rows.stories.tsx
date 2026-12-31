import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { expect, fireEvent, fn, screen, waitFor } from "storybook/test";
import { UiHostProvider } from "../host";
import { BoardRow } from "./BoardRow";
import { NavList } from "./NavList";
import {
  FIXTURE_ICON,
  FIXTURE_NOW,
  fixtureHost,
  fixtureThreads,
} from "./navFixtures";
import { ThreadHoverCard } from "./ThreadHoverCard";
import { ThreadRow } from "./ThreadRow";

const styles = stylex.create({ list: { width: "18rem" } });

const onOpen = fn();
const onPress = fn();
const onMention = fn();
const noop = () => {};

const ROWS = [
  {
    thread: fixtureThreads.auth,
    activity: { startedAtMs: FIXTURE_NOW - 83_000 },
  },
  { thread: fixtureThreads.cart, activity: { attention: "approval" as const } },
  { thread: fixtureThreads.feed, activity: { attention: "question" as const } },
  {
    thread: fixtureThreads.search,
    activity: { runningUnder: "1 sub-agent running" },
  },
  { thread: fixtureThreads.loose, activity: undefined },
];

// A list of thread rows in each state: a running turn, waiting for an
// approval or an answer, work under it, and resting with its reply's age.
function Rows({ hasProjectLine }: { hasProjectLine: boolean }) {
  return (
    <VStack gap={4} xstyle={styles.list}>
      <NavList
        label="Threads"
        ids={ROWS.map((r) => r.thread.id)}
        selectedId="auth"
      >
        {ROWS.map(({ thread, activity }, i) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            projectName="shop"
            hasProjectLine={hasProjectLine}
            branchName="main"
            isSelected={thread.id === "auth"}
            posInSet={i + 1}
            setSize={ROWS.length}
            activity={activity}
            hoverCard={
              <ThreadHoverCard
                thread={thread}
                projectName="shop"
                branchName="main"
                activity={activity}
              />
            }
            onOpen={onOpen}
            onPress={onPress}
            onDelete={noop}
            onDoneChange={noop}
            onMention={onMention}
            dragProps={{ draggable: true }}
          />
        ))}
      </NavList>
      <NavList label="Projects" ids={["board:/shop"]} selectedId={null}>
        <BoardRow
          projectPath="/shop"
          projectName="shop"
          threadId="shop-project"
          isWholeProject
          iconSrc={FIXTURE_ICON}
          isSelected={false}
          posInSet={1}
          setSize={1}
          onOpen={onOpen}
          onMention={onMention}
          onRemove={noop}
        />
      </NavList>
    </VStack>
  );
}

const meta = {
  title: "Nav/Rows",
  component: Rows,
  args: { hasProjectLine: false },
  beforeEach: () => {
    onOpen.mockClear();
    onPress.mockClear();
    onMention.mockClear();
  },
  decorators: [
    (Story) => (
      <UiHostProvider host={fixtureHost}>
        <Story />
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof Rows>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OneLine: Story = {
  play: async ({ canvas, userEvent }) => {
    const row = (name: RegExp) => canvas.getByRole("option", { name });
    await userEvent.tab();
    await expect(row(/Fix the login redirect/)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(onOpen).toHaveBeenLastCalledWith("cart");
    // One list, one stop: the next Tab is the Projects list.
    await userEvent.tab();
    await expect(row(/^shop/)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(onOpen).toHaveBeenLastCalledWith("/shop");
    await userEvent.pointer({
      target: row(/Postgres/),
      keys: "[MouseLeft]",
    });
    await expect(onPress).toHaveBeenLastCalledWith("loose");
  },
};

export const TwoLines: Story = {
  args: { hasProjectLine: true },
  play: async ({ userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{End}{Enter}");
    await expect(onOpen).toHaveBeenLastCalledWith("loose");
  },
};

// The hover card opens under a resting pointer, and never during a drag.
export const HoverCard: Story = {
  play: async ({ canvas, userEvent }) => {
    const row = () =>
      canvas.getByRole("option", { name: /Fix the login redirect/ });
    await userEvent.hover(row());
    await waitFor(
      () => expect(screen.getByText("Project checkout")).toBeVisible(),
      { timeout: 3000 },
    );
    fireEvent.dragStart(row());
    await waitFor(() =>
      expect(screen.queryByText("Project checkout")).not.toBeInTheDocument(),
    );
    fireEvent.dragEnd(row());
  },
};

// Every card is as wide as the next, however short or long its contents
// (happy-dom lays nothing out, so only Storybook can tell).
export const HoverCardWidth: Story = {
  play: async ({ canvas, userEvent }) => {
    const widths: number[] = [];
    for (const [name, fact] of [
      [/Which Postgres/, "Home folder"],
      [/Cart totals/, "ENG-482"],
    ] as const) {
      await userEvent.hover(canvas.getByRole("option", { name }));
      const card = await waitFor(
        () => {
          const said = screen.getByText(fact);
          expect(said).toBeVisible();
          return said.closest<HTMLElement>("[role='group']");
        },
        { timeout: 3000 },
      );
      // Not its box on screen, which grows as the card opens.
      widths.push(card?.offsetWidth ?? -1);
      await userEvent.unhover(canvas.getByRole("option", { name }));
      await waitFor(() =>
        expect(screen.queryByText(fact)).not.toBeInTheDocument(),
      );
    }
    await expect(widths[0]).toBe(widths[1]);
  },
};
