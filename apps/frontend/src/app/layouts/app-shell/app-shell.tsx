"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { ActiveAuditJobIndicator } from "@/features/lighthouse/active-audit-job";
import { ThemeSwitcher } from "@/features/theme-switcher";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  DevToolsLogoIcon,
  Separator,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/shared/ui";

import {
  PLATFORM_NAV_ITEMS,
  isNavItemActive,
  resolveBreadcrumbSpec,
} from "./app-shell-navigation";

function HeaderBreadcrumbs({ pathname }: { pathname: string | null }) {
  const spec = resolveBreadcrumbSpec(pathname);

  return (
    <Breadcrumb>
      <BreadcrumbList>
        {spec.parentLabel !== undefined && spec.parentLabel.length > 0 ? (
          <>
            <BreadcrumbItem>
              {spec.parentHref !== undefined && spec.parentHref.length > 0 ? (
                <BreadcrumbLink render={<Link href={spec.parentHref} />}>
                  {spec.parentLabel}
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage>{spec.parentLabel}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
            <BreadcrumbSeparator />
          </>
        ) : null}
        <BreadcrumbItem>
          <BreadcrumbPage>{spec.currentLabel}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/**
 * Application-wide shell layout owning sidebar navigation, URL-derived header breadcrumbs,
 * and the top-bar active Lighthouse Audit Job indicator.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <div className="flex h-12 w-full items-center gap-2 overflow-hidden rounded-md p-2 text-start text-sm group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!">
                <div className="flex shrink-0 items-center justify-center">
                  <DevToolsLogoIcon size={22} />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate font-semibold tracking-tight">
                    devtools
                  </span>
                </div>
              </div>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {PLATFORM_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = isNavItemActive(pathname, item.href);
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        render={<Link href={item.href} />}
                        isActive={isActive}
                        tooltip={item.title}
                      >
                        <Icon />
                        <span>{item.title}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background/90 px-4 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger className="-ms-1" />
            <Separator orientation="vertical" className="me-1 h-4" />
            <div className="min-w-0 truncate">
              <HeaderBreadcrumbs pathname={pathname} />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ActiveAuditJobIndicator />
            <ThemeSwitcher />
          </div>
        </header>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-4">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
