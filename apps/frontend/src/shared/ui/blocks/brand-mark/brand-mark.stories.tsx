import preview from "#storybook/preview";

import { DevToolsLogoIcon } from "./brand-mark";

const meta = preview.meta({
  title: "Shared/Blocks/BrandMark",
  component: DevToolsLogoIcon,
  argTypes: {
    size: {
      control: { type: "range", min: 16, max: 64, step: 2 },
    },
  },
  args: {
    size: 22,
  },
});

export const Default = meta.story({
  render: (args) => (
    <div className="flex items-center gap-6">
      <div className="flex flex-col items-center gap-1.5">
        <DevToolsLogoIcon {...args} />
        <span className="text-xs text-muted-foreground">{args.size}px</span>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <DevToolsLogoIcon size={32} />
        <span className="text-xs text-muted-foreground">32px</span>
      </div>
    </div>
  ),
});
