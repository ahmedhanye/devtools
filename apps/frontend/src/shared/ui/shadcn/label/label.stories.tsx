import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Input } from "../input";
import { Label } from "./label";

const meta = {
  title: "Shared/Shadcn/Label",
  component: Label,
} satisfies Meta<typeof Label>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <div className="flex max-w-xs flex-col gap-2">
      <Label htmlFor="target-url">Target URL</Label>
      <Input id="target-url" placeholder="https://example.com/" />
    </div>
  ),
};
