import { type HealthResponse, HealthResponseSchema } from "@devtools/core";
import { queryOptions } from "@tanstack/react-query";

import { fetchJson } from "@/shared/api";

/**
 * Fetches the live daemon health status from `GET /api/health`.
 *
 * @param signal - Optional abort signal for request cancellation.
 * @returns Schema-validated daemon health payload.
 */
function getDaemonHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return fetchJson("/api/health", {
    schema: HealthResponseSchema,
    signal,
  });
}

/**
 * TanStack Query options factory for the dashboard daemon health probe.
 *
 * @returns Query options for `GET /api/health` with retries disabled for immediate offline detection.
 */
export function daemonHealthQueryOptions(): ReturnType<
  typeof queryOptions<
    HealthResponse,
    Error,
    HealthResponse,
    readonly ["daemon", "health"]
  >
> {
  return queryOptions({
    queryKey: ["daemon", "health"] as const,
    queryFn: ({ signal }) => getDaemonHealth(signal),
    retry: false,
    staleTime: 10_000,
    refetchInterval: 10_000,
  });
}
