import { describe, expect, test } from "bun:test";

import { createBufferOutput } from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stdio from "effect/Stdio";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";
import * as TestTerminal from "effect/testing/TestTerminal";

import { runCliEffect } from "../src/app";
import { runWebCommand } from "../src/commands/web";

describe("CLI Web Command Port Conflict & Prompt Flows (Integration)", () => {
  test("runWebCommand handles occupied port when isInteractive is omitted across TTY and non-TTY runners", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("occupied"),
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          confirm: async () => false,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.length).toBeGreaterThan(0);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand boots daemon on next available port when interactive conflict is accepted", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("occupied"),
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => true,
          output,
        },
      );
      expect(outcome.exitCode).toBe(0);
      expect(outcome.instance).toBeDefined();
      expect(outcome.instance?.port).not.toBe(occupiedPort);
      expect(output.stdout.join("\n")).toContain(
        `DevTools daemon listening on http://127.0.0.1:${outcome.instance?.port}`,
      );
      await outcome.instance?.stop();
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 on port conflict when user declines", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => false,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain("Aborted server start.");
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 when interactive prompt throws", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => {
            throw new Error("terminal aborted");
          },
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        "Error: Interactive port conflict prompt failed: terminal aborted",
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand treats QuitError and aborted signal during port prompt as exitCode 130", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      const outputA = createBufferOutput();
      const outcomeA = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => {
            throw new Terminal.QuitError({});
          },
          output: outputA,
        },
      );
      expect(outcomeA.instance).toBeUndefined();
      expect(outputA.stderr).toEqual([]);
      expect(outcomeA.exitCode).toBe(130);

      const outputB = createBufferOutput();
      const controller = new AbortController();
      const outcomeB = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          signal: controller.signal,
          confirm: async () => {
            controller.abort(new Error("Received SIGINT"));
            throw new Error("prompt closed");
          },
          output: outputB,
        },
      );
      expect(outcomeB.instance).toBeUndefined();
      expect(outputB.stderr).toEqual([]);
      expect(outcomeB.exitCode).toBe(130);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 on port conflict in non-interactive mode", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => false,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        `Port ${occupiedPort} is already in use`,
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runCliEffect guards Prompt.Confirm behind TTY flags and handles QuitError as 130", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      const nonTtyOut = createBufferOutput();
      const nonTtyLayer = Layer.mergeAll(
        BunServices.layer,
        Stdio.layerTest({}),
        TestConsole.layer,
      );
      const nonTtyCode = await Effect.runPromise(
        runCliEffect(
          ["web", "--port", String(occupiedPort), "--host", "127.0.0.1"],
          {
            env: { NO_COLOR: "1" },
            output: nonTtyOut,
            isStdinTTY: false,
            isStdoutTTY: false,
            isStderrTTY: false,
          },
        ).pipe(Effect.provide(nonTtyLayer)),
      );
      expect(nonTtyCode).toBe(1);
      expect(nonTtyOut.stderr.join("\n")).toContain(
        `Port ${occupiedPort} is already in use`,
      );

      const ttyLayer = Layer.mergeAll(
        BunServices.layer,
        Stdio.layerTest({}),
        TestConsole.layer,
        TestTerminal.layer(),
      );
      const ttyOut = createBufferOutput();
      const ttyCode = await Effect.runPromise(
        Effect.gen(function* () {
          yield* TestTerminal.endInput;
          return yield* runCliEffect(
            ["web", "--port", String(occupiedPort), "--host", "127.0.0.1"],
            {
              env: { NO_COLOR: "1" },
              output: ttyOut,
              isStdinTTY: true,
              isStdoutTTY: true,
              isStderrTTY: true,
            },
          );
        }).pipe(Effect.provide(ttyLayer)),
      );
      expect(ttyCode).toBe(130);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 when no port available in range", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          findNextAvailablePort: () => null,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        "no available port was found in range",
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand disposes borrowed preflight DB on early config and port-conflict exits", async () => {
    const configEvents: string[] = [];
    const configOutcome = await runWebCommand(
      { env: { PORT: "99999" } },
      {
        output: createBufferOutput(),
        disposeDb: async () => {
          configEvents.push("disposeDb");
        },
      },
    );
    expect(configOutcome.instance).toBeUndefined();
    expect(configOutcome.exitCode).toBe(1);
    expect(configEvents).toEqual(["disposeDb"]);

    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const conflictEvents: string[] = [];
    try {
      const conflictOutcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => false,
          output: createBufferOutput(),
          disposeDb: async () => {
            conflictEvents.push("disposeDb");
          },
        },
      );
      expect(conflictOutcome.instance).toBeUndefined();
      expect(conflictOutcome.exitCode).toBe(1);
      expect(conflictEvents).toEqual(["disposeDb"]);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand handles omitted output, non-Error prompt rejection, and missing confirm port", async () => {
    // runWebCommand with omitted deps.output and non-Error prompt rejection
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    try {
      const noOutOutcome = await runWebCommand(
        { port: blocker.port ?? 0, host: "127.0.0.1" },
        { isInteractive: () => false },
      );
      expect(noOutOutcome.exitCode).toBe(1);

      const nonObjErrOut = createBufferOutput();
      const nonObjErrOutcome = await runWebCommand(
        { port: blocker.port ?? 0, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          output: nonObjErrOut,
          confirm: async () => {
            // oxlint-disable-next-line typescript/only-throw-error -- intentional null throw test
            throw null;
          },
        },
      );
      expect(nonObjErrOutcome.exitCode).toBe(1);
    } finally {
      await blocker.stop(true);
    }

    // runWebCommand interactive port conflict without confirm port
    const conflictBlocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    try {
      const noConfirmOut = createBufferOutput();
      const noConfirmRes = await runWebCommand(
        { port: conflictBlocker.port ?? 0, host: "127.0.0.1" },
        { isInteractive: () => true, output: noConfirmOut },
      );
      expect(noConfirmRes.exitCode).toBe(1);
      expect(noConfirmOut.stderr.join("\n")).toContain("already in use");
    } finally {
      await conflictBlocker.stop(true);
    }
  });

  test("runCliEffect forwards AbortSignal into Prompt.Confirm so abort cancels pending prompt and cleans up", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      let promptOpened!: () => void;
      const promptOpenedPromise = new Promise<void>((resolve) => {
        promptOpened = resolve;
      });
      let promptCleanedUp = false;
      const pendingTerminal = Terminal.make({
        columns: Effect.succeed(80),
        rows: Effect.succeed(24),
        size: Effect.die("unused"),
        readInput: Effect.acquireRelease(
          Effect.gen(function* () {
            const queue = yield* Queue.unbounded<
              Terminal.UserInput,
              Cause.Done
            >();
            promptOpened();
            return queue;
          }),
          () =>
            Effect.sync(() => {
              promptCleanedUp = true;
            }),
        ),
        readLine: Effect.never,
        display: () => Effect.void,
      });

      const controller = new AbortController();
      const layer = Layer.mergeAll(
        BunServices.layer,
        Stdio.layerTest({}),
        TestConsole.layer,
        Layer.succeed(Terminal.Terminal, pendingTerminal),
      );
      const out = createBufferOutput();
      const runPromise = Effect.runPromise(
        runCliEffect(
          ["web", "--port", String(occupiedPort), "--host", "127.0.0.1"],
          {
            env: { NO_COLOR: "1" },
            signal: controller.signal,
            output: out,
            isStdinTTY: true,
            isStdoutTTY: true,
            isStderrTTY: true,
          },
        ).pipe(Effect.provide(layer)),
      );

      await promptOpenedPromise;
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      controller.abort(new Error("cancel-prompt"));
      const code = await runPromise;
      expect(code).toBe(130);
      expect(promptCleanedUp).toBe(true);
    } finally {
      await blocker.stop(true);
    }
  });
});
