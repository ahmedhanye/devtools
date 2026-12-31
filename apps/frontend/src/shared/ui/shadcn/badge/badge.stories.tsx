import preview from "#storybook/preview";

import { Badge } from "./badge";

const meta = preview.meta({
  title: "Shared/Shadcn/Badge",
  component: Badge,
  argTypes: {
    variant: {
      control: "select",
      options: [
        "default",
        "secondary",
        "neutral",
        "info",
        "success",
        "warning",
        "destructive",
        "outline",
        "ghost",
        "link",
      ],
    },
    size: {
      control: "select",
      options: ["sm", "md"],
    },
  },
  args: {
    variant: "default",
    size: "sm",
    children: "Badge",
  },
});

export const Default = meta.story();

export const SemanticTones = meta.story({
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="default">Default</Badge>
      <Badge variant="secondary">Secondary</Badge>
      <Badge variant="neutral">Neutral</Badge>
      <Badge variant="info">Running</Badge>
      <Badge variant="success" size="md">
        96 Passing
      </Badge>
      <Badge variant="warning">Warning</Badge>
      <Badge variant="destructive">Failing</Badge>
      <Badge variant="outline">Outline</Badge>
      <Badge variant="ghost">Ghost</Badge>
      <Badge variant="link">Link</Badge>
    </div>
  ),
});
