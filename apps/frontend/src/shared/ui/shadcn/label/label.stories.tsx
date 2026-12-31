import preview from "#storybook/preview";

import { Input } from "../input";
import { Label } from "./label";

const meta = preview.meta({
  title: "Shared/Shadcn/Label",
  component: Label,
  args: {
    children: "Target URL",
    htmlFor: "target-url",
  },
});

export const Default = meta.story({
  render: (args) => (
    <div className="flex max-w-xs flex-col gap-2">
      <Label {...args} />
      <Input id="target-url" placeholder="https://example.com/" />
    </div>
  ),
});
