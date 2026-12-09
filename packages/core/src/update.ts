import { z } from "zod";

/**
 * Strict JSON output schema for `devtools update --json`.
 */
export const UpdateCommandResultSchema = z
  .object({
    status: z.enum([
      "up_to_date",
      "update_available",
      "updated",
      "blocked",
      "error",
    ]),
    currentVersion: z.string(),
    targetVersion: z.string().nullable(),
    assetName: z.string().nullable(),
    execPath: z.string(),
    updated: z.boolean(),
    daemonRunning: z.boolean(),
    warnings: z.array(z.string()),
    message: z.string(),
  })
  .strict();

/**
 * Inferred TypeScript type for `devtools update --json` output.
 */
export type UpdateCommandResult = z.infer<typeof UpdateCommandResultSchema>;
