import logoUrl from "@ai-leash/theme/wordmark.svg";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import ImageView from "./ImageView";

const meta = {
  title: "UI/ImageView",
  component: ImageView,
  args: { src: logoUrl, alt: "logo.svg", byteSize: 4812 },
  decorators: [
    (Story) => (
      <VStack width={480} height={360}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof ImageView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Broken: Story = { args: { src: "data:image/png;base64,AAAA" } };
