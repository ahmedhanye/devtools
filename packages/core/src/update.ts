import * as Schema from "effect/Schema";

/**
 * Strict JSON output schema for `devtools update --json`.
 * Decode with `STRICT_DECODE_OPTIONS`.
 */
export const UpdateCommandResultSchema = Schema.Struct({
  status: Schema.Literals([
    "up_to_date",
    "update_available",
    "updated",
    "blocked",
    "error",
  ]),
  currentVersion: Schema.String,
  targetVersion: Schema.NullOr(Schema.String),
  assetName: Schema.NullOr(Schema.String),
  execPath: Schema.String,
  updated: Schema.Boolean,
  daemonRunning: Schema.Boolean,
  warnings: Schema.Array(Schema.String),
  message: Schema.String,
});

/**
 * Inferred TypeScript type for `devtools update --json` output.
 */
export type UpdateCommandResult = typeof UpdateCommandResultSchema.Type;
