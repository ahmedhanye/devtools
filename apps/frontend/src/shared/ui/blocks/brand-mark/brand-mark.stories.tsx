import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { DevToolsLogoIcon } from "./brand-mark";

const meta = {
  title: "Shared/Blocks/BrandMark",
  component: DevToolsLogoIcon,
} satisfies Meta<typeof DevToolsLogoIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    size: 22,
  },
};

export const Large: Story = {
  args: {
    size: 32,
  },
};
