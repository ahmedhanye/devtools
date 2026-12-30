"use client";

import { useQuery } from "@tanstack/react-query";

import { daemonHealthQueryOptions } from "../api/daemon-health";

/**
 * Presentation model for the dashboard daemon status pill.
 */
export interface DaemonHealthBadgeState {
  status: "checking" | "online" | "degraded" | "offline";
  label: string;
  variant: "neutral" | "success" | "warning" | "destructive";
}

/**
 * Queries `GET /api/health` and derives the status pill state for the dashboard hero card.
 *
 * @returns Current daemon health status, label, and semantic badge variant.
 */
export function useDaemonHealth(): DaemonHealthBadgeState {
  const { data, isPending, isError } = useQuery(daemonHealthQueryOptions());

  if (isPending) {
    return {
      status: "checking",
      label: "Checking Daemon...",
      variant: "neutral",
    };
  }

  if (isError || data.status === "error") {
    return {
      status: "offline",
      label: "Loopback Daemon Offline",
      variant: "destructive",
    };
  }

  if (data.status === "degraded") {
    return {
      status: "degraded",
      label: "Loopback Daemon Degraded",
      variant: "warning",
    };
  }

  return {
    status: "online",
    label: "Loopback Daemon Online",
    variant: "success",
  };
}
