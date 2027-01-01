import { expect, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot, desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

const meta = preview.meta({
  title: "Shared/Shadcn/Tabs",
  component: Tabs,
  subcomponents: { TabsContent, TabsList, TabsTrigger },
});

function renderHorizontalTabs() {
  return (
    <Tabs defaultValue="summary" className="w-80">
      <TabsList>
        <TabsTrigger value="summary">Audit Summary</TabsTrigger>
        <TabsTrigger value="report">HTML Report</TabsTrigger>
      </TabsList>
      <TabsContent value="summary">Summary metrics panel</TabsContent>
      <TabsContent value="report">Report viewer panel</TabsContent>
    </Tabs>
  );
}

export const Default = meta.story({
  render: renderHorizontalTabs,
});

export const InteractiveTabSwitch = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: renderHorizontalTabs,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const reportTab = canvas.getByRole("tab", { name: "HTML Report" });
    await step("Switch to HTML Report tab", async () => {
      await userEvent.click(reportTab);
      await expect(canvas.getByText("Report viewer panel")).toBeVisible();
    });
  },
});

export const LineVariant = meta.story({
  render: () => (
    <Tabs defaultValue="area">
      <TabsList variant="line">
        <TabsTrigger value="area">Area</TabsTrigger>
        <TabsTrigger value="bar">Bars</TabsTrigger>
      </TabsList>
      <TabsContent value="area">Area chart mode</TabsContent>
      <TabsContent value="bar">Bar chart mode</TabsContent>
    </Tabs>
  ),
});

function renderVerticalTabs() {
  return (
    <Tabs defaultValue="summary" orientation="vertical" className="w-80">
      <TabsList>
        <TabsTrigger value="summary">Audit Summary</TabsTrigger>
        <TabsTrigger value="report">HTML Report</TabsTrigger>
      </TabsList>
      <TabsContent value="summary">Summary metrics panel</TabsContent>
      <TabsContent value="report">Report viewer panel</TabsContent>
    </Tabs>
  );
}

export const Vertical = meta.story({
  render: renderVerticalTabs,
});

export const InteractiveVerticalKeyboard = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: renderVerticalTabs,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Navigate vertical tabs with ArrowDown", async () => {
      await expect(canvas.getByRole("tablist")).toHaveAttribute(
        "aria-orientation",
        "vertical",
      );
      const summaryTab = canvas.getByRole("tab", { name: "Audit Summary" });
      const reportTab = canvas.getByRole("tab", { name: "HTML Report" });
      await userEvent.click(summaryTab);
      await userEvent.keyboard("{ArrowDown}");
      await expect(reportTab).toHaveFocus();
    });
  },
});

export const PseudoStates = meta.story({
  parameters: {
    chromatic: { modes: desktopModes },
    pseudo: {
      hover: '[role="tab"]',
      focusVisible: '[role="tab"]',
    },
  },
  render: () => (
    <Tabs defaultValue="summary" className="w-80">
      <TabsList>
        <TabsTrigger value="summary">Audit Summary</TabsTrigger>
        <TabsTrigger value="report">HTML Report</TabsTrigger>
      </TabsList>
      <TabsContent value="summary">Summary metrics panel</TabsContent>
      <TabsContent value="report">Report viewer panel</TabsContent>
    </Tabs>
  ),
});
