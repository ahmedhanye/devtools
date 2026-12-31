import { AlertCircle, CheckCircle2, Info, TriangleAlert } from "lucide-react";

import preview from "#storybook/preview";

import { Button } from "../button";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "./alert";

const meta = preview.meta({
  title: "Shared/Shadcn/Alert",
  component: Alert,
  subcomponents: { AlertAction, AlertDescription, AlertTitle },
  argTypes: {
    variant: {
      control: "select",
      options: ["default", "info", "success", "warning", "destructive"],
    },
  },
  args: {
    variant: "default",
  },
});

export const Default = meta.story({
  render: (args) => (
    <Alert {...args} className="max-w-md">
      <Info />
      <AlertTitle>Audit summary ready</AlertTitle>
      <AlertDescription>
        Diagnostic attributions and insight scores were persisted to SQLite.
      </AlertDescription>
    </Alert>
  ),
});

export const WarningWithAction = meta.story({
  args: { variant: "warning" },
  render: (args) => (
    <Alert {...args} className="max-w-md">
      <TriangleAlert />
      <AlertTitle>Audit Job already active</AlertTitle>
      <AlertDescription>
        Only one Lighthouse Audit Job may execute at a time.
      </AlertDescription>
      <AlertAction>
        <Button variant="outline" size="xs">
          View Job
        </Button>
      </AlertAction>
    </Alert>
  ),
});

export const Destructive = meta.story({
  args: { variant: "destructive" },
  render: (args) => (
    <Alert {...args} className="max-w-md">
      <AlertCircle />
      <AlertTitle>Audit failed</AlertTitle>
      <AlertDescription>
        Chromium exited before completing the navigation pass.
      </AlertDescription>
    </Alert>
  ),
});

export const InfoAndSuccess = meta.story({
  render: () => (
    <div className="flex max-w-md flex-col gap-3">
      <Alert variant="info">
        <Info />
        <AlertTitle>Live stream connected</AlertTitle>
        <AlertDescription>
          Receiving progress updates from Daemon SSE endpoint.
        </AlertDescription>
      </Alert>
      <Alert variant="success">
        <CheckCircle2 />
        <AlertTitle>Report artifact saved</AlertTitle>
        <AlertDescription>
          Standalone HTML report written to disk.
        </AlertDescription>
      </Alert>
    </div>
  ),
});
