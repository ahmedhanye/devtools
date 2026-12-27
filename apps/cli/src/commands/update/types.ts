import type { EnvMap } from "@devtools/core";
import type { ExitPort } from "@devtools/core/node";
import type { OwnershipCheckDeps } from "./ownership";

/**
 * Injectable dependencies for hermetic testing of {@link runUpdateCommand}.
 */
export interface UpdateCommandDeps {
  readonly ownership?: OwnershipCheckDeps;
  readonly currentVersion?: string;
  readonly platform?: string;
  readonly arch?: string;
  readonly releaseBaseUrl?: string;
  readonly fetch?: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>;
  readonly smokeTest?: (stagedBinaryPath: string) => Promise<string>;
  readonly checkLiveDaemon?: (env?: EnvMap) => Promise<boolean> | boolean;
  readonly signal?: AbortSignal;
  readonly log?: (chunk: string) => void;
  readonly error?: (chunk: string) => void;
  readonly exit: ExitPort;
  readonly isTTY?: boolean;
  readonly env?: EnvMap;
}

/**
 * CLI options for `devtools update`.
 */
export interface UpdateCommandOptions {
  env?: EnvMap;
  json?: boolean;
  force?: boolean;
  check?: boolean;
}
