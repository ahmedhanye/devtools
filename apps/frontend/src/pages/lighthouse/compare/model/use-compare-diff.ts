"use client";

import type { LighthouseDiffResponse } from "@devtools/lighthouse/schemas";
import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";

import { lighthouseQueries } from "@/entities/lighthouse-run";

/**
 * Fetches pairwise Insight Audit diff between baseline and target runs for {@link CompareDiffPanel}.
 */
export function useCompareDiff(
  baselineId: string,
  targetId: string | null | undefined,
): {
  diffData: LighthouseDiffResponse | undefined;
  isPending: boolean;
  errorMessage: string | null;
  handleRetryDiff: () => void;
} {
  const { data, isPending, error, refetch } = useQuery({
    ...lighthouseQueries.diff(baselineId, targetId ?? ""),
    enabled: Boolean(targetId),
  });

  const handleRetryDiff = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    diffData: data,
    isPending,
    errorMessage: error ? error.message : null,
    handleRetryDiff,
  };
}
