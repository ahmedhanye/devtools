import { FolderOpen } from "lucide-react";

import preview from "#storybook/preview";

import { Button } from "../button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./empty";

const meta = preview.meta({
  title: "Shared/Shadcn/Empty",
  component: Empty,
  subcomponents: {
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
  },
});

export const Default = meta.story({
  render: () => (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No items found</EmptyTitle>
        <EmptyDescription>
          Nothing matched your current selection.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  ),
});

export const WithIconAndAction = meta.story({
  render: () => (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderOpen />
        </EmptyMedia>
        <EmptyTitle>No Audit Runs yet</EmptyTitle>
        <EmptyDescription>
          Trigger an Audit Run to inspect scores and Core Web Vitals.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button type="button">Run Audit</Button>
      </EmptyContent>
    </Empty>
  ),
});
