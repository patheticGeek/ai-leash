import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { CentreBandEnd, DebugIds, WindowControls } from "./bandControls";
import { TopBand } from "./TopBand";

function Demo({ isDebug = false }: { isDebug?: boolean }) {
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [isEventsOpen, setIsEventsOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <TopBand
        start={<Text>Last: {last}</Text>}
        end={
          <CentreBandEnd
            debugIds={
              isDebug && (
                <DebugIds
                  projectRoot="/home/me/website"
                  projectId="p1"
                  threadId="t1"
                  sessionId={null}
                />
              )
            }
            acpEvents={
              isDebug
                ? {
                    isOpen: isEventsOpen,
                    onToggle: () => setIsEventsOpen(!isEventsOpen),
                  }
                : undefined
            }
            sidePanel={{
              isOpen: isPanelOpen,
              shortcut: "⌃J",
              onToggle: () => setIsPanelOpen(!isPanelOpen),
            }}
            windowControls={
              <WindowControls
                isMaximized={isMaximized}
                onMinimize={() => setLast("minimize")}
                onToggleMaximize={() => setIsMaximized(!isMaximized)}
                onClose={() => setLast("close")}
              />
            }
          >
            <Button size="sm" variant="ghost" label="Actions" />
          </CentreBandEnd>
        }
      />
    </VStack>
  );
}

const meta = {
  title: "Shell/Band controls",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// The window's controls join the centre's band once the side panel is closed.
export const CentreBand: Story = {
  play: async ({ canvas, userEvent }) => {
    const button = (name: string) => canvas.getByRole("button", { name });
    await expect(canvas.queryByRole("button", { name: "Minimize" })).toBeNull();
    await userEvent.tab();
    await expect(button("Actions")).toHaveFocus();
    await userEvent.tab();
    await expect(button("Close side panel (⌃J)")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(button("Open side panel (⌃J)")).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: minimize")).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(button("Restore")).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: close")).toBeInTheDocument();
  },
};

export const DebugMode: Story = {
  args: { isDebug: true },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("p1 / t1 / —")).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Open ACP Events" }),
    );
    await expect(
      canvas.getByRole("button", { name: "Close ACP Events" }),
    ).toBeInTheDocument();
  },
};
