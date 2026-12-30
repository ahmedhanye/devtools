import preview from "#storybook/preview";

import { Button } from "../button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./card";

const meta = preview.meta({
  title: "Shared/Shadcn/Card",
  component: Card,
  subcomponents: {
    CardAction,
    CardContent,
    CardDescription,
    CardFooter,
    CardHeader,
    CardTitle,
  },
  argTypes: {
    size: {
      control: "select",
      options: ["default", "sm"],
    },
  },
  args: {
    size: "default",
  },
});

export const Default = meta.story({
  render: (args) => (
    <Card {...args} className="w-96">
      <CardHeader>
        <CardTitle>Card Title</CardTitle>
        <CardDescription>Card description and metadata.</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm">
            Action
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">
          This is the primary content area inside the card.
        </p>
      </CardContent>
      <CardFooter>
        <p className="text-xs text-muted-foreground">Card footer information</p>
      </CardFooter>
    </Card>
  ),
});

export const Small = meta.story({
  args: { size: "sm" },
  render: (args) => (
    <Card {...args} className="w-80">
      <CardHeader>
        <CardTitle>Compact Card</CardTitle>
        <CardDescription>Small size variant</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">Compact card body text.</p>
      </CardContent>
    </Card>
  ),
});
