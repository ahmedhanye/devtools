import type { EnvMap } from "@devtools/core";

import type { OwnershipCheckDeps } from "./ownership";

/**
 * Injectable dependencies for hermetic testing of {@link runUpdateCommand}.
 */
export interface UpdateCommandDeps {
  readonly ownership?: OwnershipCheckDeps | undefined;
  readonly currentVersion?: string | undefined;
  readonly platform?: string | undefined;
  readonly arch?: string | undefined;
  readonly releaseBaseUrl?: string | undefined;
  readonly fetch?:
    | ((input: string | URL | Request, init?: RequestInit) => Promise<Response>)
    | undefined;
  readonly smokeTest?:
    | ((stagedBinaryPath: string) => Promise<string>)
    | undefined;
  readonly checkLiveDaemon?:
    | ((env?: EnvMap) => Promise<boolean> | boolean)
    | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly log?: ((chunk: string) => void) | undefined;
  readonly error?: ((chunk: string) => void) | undefined;
  readonly isTTY?: boolean | undefined;
  readonly env?: EnvMap | undefined;
}

/**
 * CLI options for `devtools update`.
 */
export interface UpdateCommandOptions {
  env?: EnvMap | undefined;
  json?: boolean | undefined;
  force?: boolean | undefined;
  check?: boolean | undefined;
}
