import { describe, expect, it } from "bun:test";

import { isPidAlive } from "../src/process";

describe("isPidAlive (Unit)", () => {
  it("returns false for invalid or non-positive PIDs without calling probe", () => {
    let probed = false;
    const probeGuard = () => {
      probed = true;
    };
    expect(isPidAlive(0, probeGuard)).toBe(false);
    expect(isPidAlive(-1, probeGuard)).toBe(false);
    expect(isPidAlive(1.5, probeGuard)).toBe(false);
    expect(probed).toBe(false);
  });

  it("uses default process.kill probe for live and nonexistent PIDs", () => {
    expect(isPidAlive(process.pid)).toBe(true);
    expect(isPidAlive(999_999)).toBe(false);
  });

  it("handles EPERM, ESRCH, and non-object probe errors", () => {
    expect(isPidAlive(1234, () => {})).toBe(true);
    expect(
      isPidAlive(1234, () => {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      }),
    ).toBe(true);
    expect(
      isPidAlive(1234, () => {
        throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
      }),
    ).toBe(false);
    expect(
      isPidAlive(1234, () => {
        // oxlint-disable-next-line typescript/only-throw-error -- testing non-Error thrown value handling
        throw "non-object";
      }),
    ).toBe(true);
  });
});
