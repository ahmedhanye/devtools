import type { ExitPort } from "@devtools/core/node";

import {
  runServerCli,
  type ServerCliDeps,
  type ServerInstance,
} from "./server";

/**
 * Optional dependency overrides accepted by {@link executeServerMain}.
 */
export type ServerMainDeps = Omit<ServerCliDeps, "exit"> & {
  /** Override process exit handler (`process.exit` by default). */
  exit?: ExitPort;
};

const defaultExit: ExitPort = (code) => {
  process.exit(code);
};

/**
 * Starts the API server CLI when executed as the primary module entrypoint.
 */
export function executeServerMain(
  isMain: boolean,
  deps?: ServerMainDeps,
): Promise<ServerInstance | undefined> | undefined {
  if (!isMain) {
    return undefined;
  }
  return runServerCli({
    ...deps,
    env: deps?.env ?? process.env,
    exit: deps?.exit ?? defaultExit,
  });
}

void executeServerMain(import.meta.main);
