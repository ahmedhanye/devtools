import type {
  ActiveAuditJobResponse,
  LighthouseDiffResponse,
  LighthouseRunDetail,
  ListLighthouseRunsQuery,
  ListLighthouseRunsResponse,
} from "@devtools/lighthouse/schemas";
import { queryOptions } from "@tanstack/react-query";

import {
  getActiveAuditJob,
  getLighthouseDiff,
  getLighthouseRun,
  listLighthouseRuns,
} from "./lighthouse-api";

/**
 * TanStack Query key & options factory for Lighthouse runs, diffs, and active jobs.
 */
export const lighthouseQueries = {
  all: (): readonly ["lighthouse"] => ["lighthouse"] as const,
  lists: (): readonly ["lighthouse", "runs"] =>
    [...lighthouseQueries.all(), "runs"] as const,
  list: (
    filters: ListLighthouseRunsQuery = {},
  ): ReturnType<
    typeof queryOptions<
      ListLighthouseRunsResponse,
      Error,
      ListLighthouseRunsResponse,
      readonly ["lighthouse", "runs", ListLighthouseRunsQuery]
    >
  > =>
    queryOptions({
      queryKey: [...lighthouseQueries.lists(), filters] as const,
      queryFn: ({ signal }) => listLighthouseRuns(filters, signal),
    }),
  recentUrls: (): ReturnType<
    typeof queryOptions<
      ListLighthouseRunsResponse,
      Error,
      ListLighthouseRunsResponse,
      readonly ["lighthouse", "recent-urls"]
    >
  > =>
    queryOptions({
      queryKey: [...lighthouseQueries.all(), "recent-urls"] as const,
      queryFn: ({ signal }) =>
        listLighthouseRuns({ limit: 100, offset: 0 }, signal),
      staleTime: 30_000,
    }),
  detail: (
    runId: string,
  ): ReturnType<
    typeof queryOptions<
      LighthouseRunDetail,
      Error,
      LighthouseRunDetail,
      readonly ["lighthouse", "run", string]
    >
  > =>
    queryOptions({
      queryKey: [...lighthouseQueries.all(), "run", runId] as const,
      queryFn: ({ signal }) => getLighthouseRun(runId, signal),
    }),
  diff: (
    baselineId: string,
    comparisonId: string,
  ): ReturnType<
    typeof queryOptions<
      LighthouseDiffResponse,
      Error,
      LighthouseDiffResponse,
      readonly ["lighthouse", "diff", string, string]
    >
  > =>
    queryOptions({
      queryKey: [
        ...lighthouseQueries.all(),
        "diff",
        baselineId,
        comparisonId,
      ] as const,
      queryFn: ({ signal }) =>
        getLighthouseDiff(baselineId, comparisonId, signal),
    }),
  activeJob: (): ReturnType<
    typeof queryOptions<
      ActiveAuditJobResponse,
      Error,
      ActiveAuditJobResponse,
      readonly ["lighthouse", "active-job"]
    >
  > =>
    queryOptions({
      queryKey: [...lighthouseQueries.all(), "active-job"] as const,
      queryFn: ({ signal }) => getActiveAuditJob(signal),
      staleTime: 1_000,
      refetchOnWindowFocus: "always",
      refetchInterval: (query) =>
        query.state.data?.active === true ? 4_000 : false,
    }),
};

/**
 * Mutation keys shared across Lighthouse audit triggers.
 */
export const lighthouseMutationKeys = {
  triggerAudit: ["lighthouse", "trigger-audit"] as const,
};
