import { describe, expect, it } from "bun:test";
import { createMoonWorkerHandler } from "../src/lib/landing/moon-worker";

describe("moon-worker unit tests", () => {
  it("renders a transferable RGBA buffer for a moon render request", () => {
    const handleMessage = createMoonWorkerHandler(64, 32);
    const { response, transfer } = handleMessage({
      type: "render",
      requestId: 1,
      bufSize: 32,
      radius: 14,
      rot: 0.35,
      lightMode: false,
    });

    expect(response.type).toBe("frame");
    expect(response.requestId).toBe(1);
    expect(response.bufSize).toBe(32);
    expect(response.buffer).toBeInstanceOf(ArrayBuffer);
    expect(response.buffer.byteLength).toBe(32 * 32 * 4);
    expect(transfer).toEqual([response.buffer]);

    const pixels = new Uint8ClampedArray(response.buffer);
    // Center pixel (16, 16) is inside the moon sphere and must be opaque.
    const centerAlpha = pixels[(16 * 32 + 16) * 4 + 3];
    expect(centerAlpha).toBe(255);
  });
});
