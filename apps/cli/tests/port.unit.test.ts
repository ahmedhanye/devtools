import { describe, expect, test } from "bun:test";

import {
  findNextAvailablePort,
  isPortAvailable,
} from "../src/commands/web/port";

describe("Port Detection Utilities (Unit)", () => {
  test("isPortAvailable returns true for ephemeral port 0", async () => {
    expect(await isPortAvailable(0)).toBe(true);
  });

  test("isPortAvailable returns false for invalid port numbers", async () => {
    expect(await isPortAvailable(-1)).toBe(false);
    expect(await isPortAvailable(70000)).toBe(false);
  });

  test("findNextAvailablePort returns null for boundary ports", async () => {
    expect(await findNextAvailablePort(65535)).toBeNull();
    expect(await findNextAvailablePort(-5)).toBeNull();
    expect(await findNextAvailablePort(0)).toBeNull();
  });
});
