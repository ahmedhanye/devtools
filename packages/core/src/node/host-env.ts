import {
  homedir,
  networkInterfaces,
  platform,
  tmpdir,
  type NetworkInterfaceInfo,
} from "node:os";

export type { NetworkInterfaceInfo };

/**
 * Returns the current user's home directory from `node:os`.
 *
 * Centralized here so backend and CLI packages never import `node:os` directly.
 */
export function getHostHomeDir(): string {
  return homedir();
}

/**
 * Returns the operating system's default temporary directory from `node:os`.
 */
export function getHostTempDir(): string {
  return tmpdir();
}

/**
 * Returns the operating system platform identifier from `node:os`.
 */
export function getHostPlatform(): NodeJS.Platform {
  return platform();
}

/**
 * Returns the host's network interfaces dictionary from `node:os`.
 */
export function getHostNetworkInterfaces(): NodeJS.Dict<
  NetworkInterfaceInfo[]
> {
  return networkInterfaces();
}
