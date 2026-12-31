import preview from "#storybook/preview";

import { Skeleton } from "./skeleton";

const meta = preview.meta({
  title: "Shared/Shadcn/Skeleton",
  component: Skeleton,
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "card"],
    },
  },
});

export const Default = meta.story({
  render: (args) => <Skeleton {...args} className="h-6 w-48" />,
});

export const CardPlaceholder = meta.story({
  render: () => (
    <div className="flex w-80 flex-col gap-3">
      <Skeleton variant="card" className="h-32 w-full" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </div>
  ),
});
