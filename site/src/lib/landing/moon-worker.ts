import { buildLunarMaps, renderMoonPixels, type LunarMaps } from "./moon-math";

export interface MoonWorkerRequest {
  readonly type: "render";
  readonly requestId: number;
  readonly bufSize: number;
  readonly radius: number;
  readonly rot: number;
  readonly lightMode: boolean;
}

export interface MoonWorkerResponse {
  readonly type: "frame";
  readonly requestId: number;
  readonly bufSize: number;
  readonly buffer: ArrayBuffer;
}

export interface MoonWorkerHandlerResult {
  readonly response: MoonWorkerResponse;
  readonly transfer: [ArrayBuffer];
}

/**
 * Creates a stateful message handler that lazily builds and caches lunar surface
 * maps on first render request and returns a transferable RGBA pixel buffer.
 */
export function createMoonWorkerHandler(
  mapWidth = 768,
  mapHeight = 384,
): (request: MoonWorkerRequest) => MoonWorkerHandlerResult {
  let cachedMaps: LunarMaps | null = null;

  return (request: MoonWorkerRequest): MoonWorkerHandlerResult => {
    cachedMaps ??= buildLunarMaps(mapWidth, mapHeight);
    const pixels = new Uint8ClampedArray(request.bufSize * request.bufSize * 4);
    renderMoonPixels(
      pixels,
      request.bufSize,
      request.radius,
      request.rot,
      request.lightMode,
      cachedMaps,
    );
    return {
      response: {
        type: "frame",
        requestId: request.requestId,
        bufSize: request.bufSize,
        buffer: pixels.buffer,
      },
      transfer: [pixels.buffer],
    };
  };
}

export interface WorkerGlobalScopeLike {
  postMessage: (message: MoonWorkerResponse, transfer: Transferable[]) => void;
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<MoonWorkerRequest>) => void,
  ) => void;
}

function isWorkerGlobalScope(value: unknown): value is WorkerGlobalScopeLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "postMessage" in value &&
    typeof value.postMessage === "function" &&
    "addEventListener" in value &&
    typeof value.addEventListener === "function"
  );
}

/**
 * Attaches the lunar pixel renderer message handler to a worker global scope.
 */
export function attachMoonWorkerScope(
  workerScope: WorkerGlobalScopeLike,
  mapWidth = 768,
  mapHeight = 384,
): void {
  const handleRequest = createMoonWorkerHandler(mapWidth, mapHeight);

  workerScope.addEventListener("message", (event) => {
    const req: unknown = event.data;
    if (
      typeof req !== "object" ||
      req === null ||
      !("type" in req) ||
      req.type !== "render"
    ) {
      return;
    }
    const { response, transfer } = handleRequest(event.data);
    workerScope.postMessage(response, transfer);
  });
}

const globalScope: unknown = globalThis;
if (
  typeof globalThis.document === "undefined" &&
  isWorkerGlobalScope(globalScope)
) {
  attachMoonWorkerScope(globalScope);
}
