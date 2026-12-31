"use client";

import { ArrowRight, Gauge, GitCompare, Play, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";

import { TriggerAuditSheet } from "@/features/lighthouse/trigger-audit";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DevToolsLogoIcon,
} from "@/shared/ui";

import { useDaemonHealth } from "../model/use-daemon-health";

const LINK_LAUNCHERS = [
  {
    title: "Audit History",
    description:
      "Filter persisted runs by URL, device profile, and throttling method.",
    href: "/lighthouse",
    ctaLabel: "Open History",
    Icon: Gauge,
  },
  {
    title: "Compare Runs",
    description:
      "Pin a baseline run and inspect score trends and Core Web Vitals deltas.",
    href: "/lighthouse/compare",
    ctaLabel: "Open Compare",
    Icon: GitCompare,
  },
] as const;

/**
 * Primary dashboard presentation page rendering the editorial welcome hero and quick launchers.
 *
 * @returns Dashboard page presentation component.
 */
export function DashboardPage() {
  const [triggerOpen, setTriggerOpen] = useState(false);
  const daemonHealth = useDaemonHealth();

  const handleOpenTrigger = useCallback(() => {
    setTriggerOpen(true);
  }, []);

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3.5 sm:items-center">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-tile">
                <DevToolsLogoIcon size={28} />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-semibold tracking-tight text-foreground">
                    Welcome to DevTools
                  </h1>
                  <Badge variant={daemonHealth.variant}>
                    {daemonHealth.label}
                  </Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Local-first Lighthouse auditing, Core Web Vitals diagnostics,
                  and multi-run regression tracking.
                </p>
              </div>
            </div>

            <Button
              type="button"
              className="shrink-0 self-start sm:self-center"
              onClick={handleOpenTrigger}
            >
              <Plus className="size-4" />
              <span>New Audit</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {LINK_LAUNCHERS.map(({ title, description, href, ctaLabel, Icon }) => (
          <Card key={href} size="sm" className="justify-between">
            <CardHeader>
              <div className="mb-1 flex size-9 items-center justify-center rounded-md border border-border bg-surface-tile text-primary">
                <Icon className="size-4" aria-hidden="true" />
              </div>
              <CardTitle>{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link
                href={href}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <span>{ctaLabel}</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>
        ))}

        <Card size="sm" className="justify-between">
          <CardHeader>
            <div className="mb-1 flex size-9 items-center justify-center rounded-md border border-border bg-surface-tile text-primary">
              <Play className="size-4" aria-hidden="true" />
            </div>
            <CardTitle>Trigger Audit</CardTitle>
            <CardDescription>
              Launch a single-pass or multi-iteration Representative Run audit.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenTrigger}
            >
              <span>Configure Run</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      </div>

      <TriggerAuditSheet open={triggerOpen} onOpenChange={setTriggerOpen} />
    </div>
  );
}
