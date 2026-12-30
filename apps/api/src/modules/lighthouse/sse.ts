import type {
  AuditJobManager,
  AuditJobStreamEvent,
} from "@devtools/lighthouse/application";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const SSE_BUFFER_SIZE = 64;

const encodeUnknownJson = Schema.encodeUnknownResult(
  Schema.fromJsonString(Schema.Unknown),
);

function formatSseEvent(event: string, data: unknown): string {
  const encoded = encodeUnknownJson(data);
  const serialized = Result.isSuccess(encoded) ? encoded.success : "{}";
  return `event: ${event}\ndata: ${serialized}\n\n`;
}

/**
 * Builds a bounded, keepalive-enabled SSE byte stream for an active or retained audit job.
 */
export function createAuditSseStream(
  jobManager: AuditJobManager,
  jobId: string,
  keepaliveIntervalMs: number,
): Stream.Stream<Uint8Array> {
  const eventStream = Stream.callback<string>(
    (queue) =>
      Effect.gen(function* () {
        let subscription: {
          initialTerminal: boolean;
          unsubscribe: () => void;
        } | null = null;
        let closed = false;

        const unsubscribe = () => {
          if (closed) return;
          closed = true;
          subscription?.unsubscribe();
          subscription = null;
        };

        // Guarantee unsubscribe on client disconnect/interrupt without cancelling the running job.
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

        subscription = jobManager.subscribe(
          jobId,
          (event: AuditJobStreamEvent) => {
            if (closed) return;
            if (event.type === "progress") {
              if (
                !Queue.offerUnsafe(
                  queue,
                  formatSseEvent("progress", event.data),
                )
              ) {
                unsubscribe();
              }
              return;
            }
            const eventName = event.type === "complete" ? "complete" : "error";
            const offered = Queue.offerUnsafe(
              queue,
              formatSseEvent(eventName, event.data),
            );
            unsubscribe();
            if (offered) {
              Queue.endUnsafe(queue);
            }
          },
        );

        if (!subscription) {
          // Job expired between hasJob() and subscribe(): close cleanly with empty 200 SSE stream.
          Queue.endUnsafe(queue);
        }
      }),
    { bufferSize: SSE_BUFFER_SIZE, strategy: "sliding" },
  );

  // Delay before the first heartbeat so retained terminal streams emit no spurious keepalive frame.
  const keepaliveStream = Stream.fromEffectRepeat(
    Effect.sleep(Duration.millis(keepaliveIntervalMs)).pipe(
      Effect.as(": keepalive\n\n"),
    ),
  );

  return eventStream.pipe(
    Stream.merge(keepaliveStream, { haltStrategy: "left" }),
    Stream.encodeText,
  );
}
