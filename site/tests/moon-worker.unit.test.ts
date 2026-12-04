import { describe, expect, it } from "bun:test";
import {
  attachMoonWorkerScope,
  createMoonWorkerHandler,
  type MoonWorkerRequest,
  type MoonWorkerResponse,
  type WorkerGlobalScopeLike,
} from "../src/lib/landing/moon-worker";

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
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(response.buffer);

    const pixels = new Uint8ClampedArray(response.buffer);
    // Center pixel (16, 16) is inside the moon sphere and must be opaque.
    const centerAlpha = pixels[(16 * 32 + 16) * 4 + 3];
    expect(centerAlpha).toBe(255);
  });

  it("attaches to a worker scope, ignores non-render messages, and posts frame responses", () => {
    let messageListener:
      | ((event: MessageEvent<MoonWorkerRequest>) => void)
      | null = null;
    const posted: Array<{
      message: MoonWorkerResponse;
      transfer: Transferable[];
    }> = [];

    const fakeScope: WorkerGlobalScopeLike = {
      addEventListener(type, listener) {
        if (type === "message") {
          messageListener = listener;
        }
      },
      postMessage(message, transfer) {
        posted.push({ message, transfer });
      },
    };

    attachMoonWorkerScope(fakeScope, 64, 32);
    expect(messageListener).not.toBeNull();

    // Non-render message is ignored
    messageListener!({
      data: { type: "ping" } as unknown as MoonWorkerRequest,
    } as MessageEvent<MoonWorkerRequest>);
    expect(posted).toHaveLength(0);

    // Valid render message posts frame with transferable buffer
    messageListener!({
      data: {
        type: "render",
        requestId: 42,
        bufSize: 32,
        radius: 14,
        rot: 0.5,
        lightMode: true,
      },
    } as MessageEvent<MoonWorkerRequest>);

    expect(posted).toHaveLength(1);
    const { message, transfer } = posted[0]!;
    expect(message.type).toBe("frame");
    expect(message.requestId).toBe(42);
    expect(message.bufSize).toBe(32);
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(message.buffer);

    const pixels = new Uint8ClampedArray(message.buffer);
    expect(pixels[(16 * 32 + 16) * 4 + 3]).toBe(255);
  });
});
