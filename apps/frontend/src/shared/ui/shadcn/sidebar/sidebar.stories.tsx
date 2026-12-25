import {
  chromaticDisableSnapshot,
  desktopModes,
  responsiveModes,
} from "#storybook/modes";
import preview from "#storybook/preview";
import { TooltipProvider } from "../tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
} from "./sidebar";
import { expect, userEvent, waitFor, within } from "storybook/test";

function clearSidebarStorage(Story: React.ComponentType) {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem("sidebar_state");
    } catch {
      // Ignore storage errors in restricted environments
    }
  }
  return <Story />;
}

function SampleSidebar({
  defaultOpen = true,
  collapsible = "icon",
}: {
  defaultOpen?: boolean;
  collapsible?: "offcanvas" | "icon" | "none";
}) {
  return (
    <TooltipProvider>
      <SidebarProvider defaultOpen={defaultOpen}>
        <Sidebar collapsible={collapsible}>
          <SidebarHeader>
            <div className="px-2 py-1 text-sm font-semibold">DevTools</div>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Navigation</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive tooltip="Dashboard">
                      <span>Dashboard</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton tooltip="Lighthouse">
                      <span>Lighthouse</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarSeparator />
          <SidebarFooter>
            <div className="px-2 py-1 text-xs text-muted-foreground">v1.0</div>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset>
          <header className="flex h-12 items-center gap-2 border-b border-border px-4">
            <SidebarTrigger />
            <span className="text-sm font-medium">Overview</span>
          </header>
          <div className="p-4 text-sm text-muted-foreground">
            Workspace content area.
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}

const meta = preview.meta({
  title: "Shared/Shadcn/Sidebar",
  component: Sidebar,
  subcomponents: {
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarInset,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarMenuSkeleton,
    SidebarProvider,
    SidebarSeparator,
    SidebarTrigger,
  },
  decorators: [clearSidebarStorage],
  parameters: {
    chromatic: {
      modes: responsiveModes,
    },
  },
});

export const Default = meta.story({
  render: () => <SampleSidebar defaultOpen />,
});

export const Collapsed = meta.story({
  // Mobile Collapsed renders the same closed Sheet as mobile Default; snapshot desktop only.
  parameters: {
    chromatic: {
      modes: desktopModes,
    },
  },
  render: () => <SampleSidebar defaultOpen={false} collapsible="icon" />,
});

export const Loading = meta.story({
  render: () => (
    <TooltipProvider>
      <SidebarProvider defaultOpen>
        <Sidebar collapsible="none">
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Loading</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
      </SidebarProvider>
    </TooltipProvider>
  ),
});

export const InteractiveToggle = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => <SampleSidebar defaultOpen />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const sidebar = canvasElement.querySelector('[data-slot="sidebar"]');
    const trigger = canvas.getByRole("button", { name: "Toggle Sidebar" });

    await step("Collapse sidebar and verify persistence", async () => {
      await expect(sidebar).toHaveAttribute("data-state", "expanded");
      await expect(trigger).toBeInTheDocument();
      await userEvent.click(trigger);
      await waitFor(async () => {
        await expect(sidebar).toHaveAttribute("data-state", "collapsed");
        await expect(window.localStorage.getItem("sidebar_state")).toBe(
          "false",
        );
      });
    });

    await step("Expand sidebar and verify persistence", async () => {
      await userEvent.click(trigger);
      await waitFor(async () => {
        await expect(sidebar).toHaveAttribute("data-state", "expanded");
        await expect(window.localStorage.getItem("sidebar_state")).toBe("true");
      });
    });
  },
});
