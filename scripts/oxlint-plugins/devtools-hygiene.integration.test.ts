import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const PLUGIN_PATH = path.resolve(import.meta.dir, "devtools-hygiene.mjs");

interface LintDiagnostic {
  code: string;
  message: string;
}

async function runPluginOnFiles(
  rules: Record<string, "error" | "warn" | "off">,
  files: Record<string, string>,
): Promise<LintDiagnostic[]> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "devtools-hygiene-int-"));
  try {
    const filePaths: string[] = [];
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(dir, rel);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content, "utf8");
      filePaths.push(full);
    }
    const configPath = path.join(dir, ".oxlintrc.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        jsPlugins: [PLUGIN_PATH],
        categories: {
          correctness: "off",
          suspicious: "off",
          pedantic: "off",
          style: "off",
          perf: "off",
          restriction: "off",
          nursery: "off",
        },
        rules,
      }),
      "utf8",
    );
    const proc = Bun.spawn(
      [
        "bunx",
        "oxlint",
        "-c",
        configPath,
        "--disable-nested-config",
        "--format=json",
        ...filePaths,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const out = await new Response(proc.stdout).text();
    const err = await new Response(proc.stderr).text();
    await proc.exited;
    if (!out.trim().startsWith("{")) {
      throw new Error(`Unexpected oxlint output: ${out}\n${err}`);
    }
    const parsed = JSON.parse(out) as { diagnostics?: LintDiagnostic[] };
    return parsed.diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("devtools-hygiene oxlint plugin (Integration)", () => {
  test("loads in real oxlint and reports all four rules cleanly", async () => {
    const diagnostics = await runPluginOnFiles(
      {
        "devtools/oxlint-disable-format": "error",
        "devtools/no-internal-barrel-reexport": "error",
        "devtools/no-unit-test-runtime": "error",
        "devtools/no-prohibited-test-selector": "error",
      },
      {
        "apps/frontend/src/features/demo/ui/barrel.ts":
          'export { Demo } from "./demo";\n',
        "src/sample.ts":
          "// oxlint-disable-next-line no-control-regex\nexport const x = 1;\n",
        "tests/bad.unit.test.ts": [
          "const s = Bun.serve({ fetch: () => new Response('ok') });",
          "const el = document.querySelector('.foo');",
          "export { s, el };",
        ].join("\n"),
      },
    );
    const codes = diagnostics.map((d) => d.code).toSorted();
    expect(codes).toEqual([
      "devtools(no-internal-barrel-reexport)",
      "devtools(no-prohibited-test-selector)",
      "devtools(no-unit-test-runtime)",
      "devtools(oxlint-disable-format)",
    ]);
  });

  test("flags BunServices.layer and BunFileSystem.layer leaks in real oxlint", async () => {
    const diagnostics = await runPluginOnFiles(
      {
        "devtools/no-unit-test-runtime": "error",
      },
      {
        "tests/runtime-leak.unit.test.ts": [
          'import { BunServices } from "@effect/platform-bun";',
          'import * as BunFs from "@effect/platform-bun/BunFileSystem";',
          'import { layer as nodeFsLayer } from "@effect/platform-node/NodeFileSystem";',
          "export const layers = [BunServices.layer, BunFs.layer, nodeFsLayer];",
        ].join("\n"),
        "tests/runtime-ok.integration.test.ts": [
          'import { BunServices } from "@effect/platform-bun";',
          "export const layer = BunServices.layer;",
        ].join("\n"),
      },
    );
    expect(diagnostics.map((d) => d.code)).toEqual([
      "devtools(no-unit-test-runtime)",
      "devtools(no-unit-test-runtime)",
      "devtools(no-unit-test-runtime)",
    ]);
    const messages = diagnostics.map((d) => d.message);
    expect(messages[0]).toContain("nodeFsLayer");
    expect(messages[1]).toContain("BunServices.layer");
    expect(messages[2]).toContain("BunFs.layer");
  });

  test("ignores type-only imports and catches cp namespace, computed access, .mts files, and BunHttpServer", async () => {
    const diagnostics = await runPluginOnFiles(
      {
        "devtools/no-unit-test-runtime": "error",
      },
      {
        "tests/type-only.unit.test.ts": [
          'import type { layer } from "@effect/platform-bun/BunFileSystem";',
          'import { type BunServices } from "@effect/platform-bun";',
          "export type T = typeof layer | typeof BunServices;",
        ].join("\n"),
        "tests/new-cases.unit.test.mts": [
          'import * as cp from "node:child_process";',
          'import { BunHttpServer } from "@effect/platform-bun";',
          'const out = cp.spawnSync("echo", ["hi"]);',
          'const srv = Bun["serve"]({ fetch: () => new Response("ok") });',
          'const layer = BunHttpServer["layer"];',
          "export { out, srv, layer };",
        ].join("\n"),
      },
    );
    expect(diagnostics.map((d) => d.code)).toEqual([
      "devtools(no-unit-test-runtime)",
      "devtools(no-unit-test-runtime)",
      "devtools(no-unit-test-runtime)",
    ]);
    const messages = diagnostics.map((d) => d.message);
    expect(messages[0]).toContain("cp.spawnSync");
    expect(messages[1]).toContain("Bun.serve");
    expect(messages[2]).toContain("BunHttpServer.layer");
  });

  test("enforces devtools/no-chromatic-snapshot-on-play in real oxlint", async () => {
    const diagnostics = await runPluginOnFiles(
      {
        "devtools/no-chromatic-snapshot-on-play": "error",
      },
      {
        "apps/frontend/src/flagged.stories.tsx": [
          'import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";',
          'import preview from "#storybook/preview";',
          "const meta = preview.meta({ component: () => null });",
          "async function clickButton(btn: HTMLElement) {",
          "  await userEvent.click(btn);",
          "}",
          "async function runHelper(btn: HTMLElement) {",
          "  await clickButton(btn);",
          "}",
          "export const DirectUserEvent = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const HelperWrapped = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await runHelper(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const DirectFireEvent = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    fireEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const DirectFireEventCall = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    fireEvent(within(canvasElement).getByRole('button'), new Event('click'));",
          "  },",
          "});",
          "const myInteractivePlay = async ({ canvasElement }: { canvasElement: HTMLElement }) => {",
          "  await userEvent.click(within(canvasElement).getByRole('button'));",
          "};",
          "export const IdentifierPlay = meta.story({",
          "  play: myInteractivePlay,",
          "});",
          "export const SatisfiesObjectStory = {",
          "  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "} satisfies Record<string, unknown>;",
          "export const AsConstStoryCall = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "} as const);",
          "export const ParenthesizedSatisfiesStory = meta.story((({",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "}) satisfies Record<string, unknown>));",
          "export const NestedAsSatisfiesExport = ({",
          "  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "} as const) satisfies Record<string, unknown>;",
          "export const PureSettle = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await waitFor(async () => {",
          "      await expect(within(canvasElement).getByRole('button')).toBeVisible();",
          "    });",
          "  },",
          "});",
          "export const DisabledIdentifier = meta.story({",
          "  parameters: { chromatic: chromaticDisableSnapshot },",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const DisabledObject = meta.story({",
          "  parameters: { chromatic: { disableSnapshot: true } },",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const DocumentedOverride = meta.story({",
          "  // oxlint-disable-next-line devtools/no-chromatic-snapshot-on-play -- internal menu state",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
        ].join("\n"),
        "apps/frontend/src/meta-disabled.stories.tsx": [
          'import { userEvent, within } from "storybook/test";',
          'import { chromaticDisableSnapshot } from "#storybook/modes";',
          'import preview from "#storybook/preview";',
          "const meta = preview.meta({",
          "  component: () => null,",
          "  parameters: { chromatic: chromaticDisableSnapshot },",
          "});",
          "export const AllowedByMeta = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const ReEnabledStory = meta.story({",
          "  parameters: { chromatic: { disableSnapshot: false } },",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
        ].join("\n"),
        "apps/frontend/src/meta-object-disabled.stories.tsx": [
          'import { userEvent, within } from "storybook/test";',
          'import preview from "#storybook/preview";',
          "const meta = preview.meta({",
          "  component: () => null,",
          "  parameters: { chromatic: { disableSnapshot: true } },",
          "});",
          "export const AllowedByMetaObject = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
          "export const ReEnabledByObject = meta.story({",
          "  parameters: { chromatic: { disableSnapshot: false } },",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
        ].join("\n"),
        "apps/frontend/src/meta-wrapped-disabled.stories.ts": [
          'import { userEvent, within } from "storybook/test";',
          'import { chromaticDisableSnapshot } from "#storybook/modes";',
          'import preview from "#storybook/preview";',
          "const meta = preview.meta({",
          "  component: () => null,",
          "  parameters: { chromatic: chromaticDisableSnapshot },",
          "} satisfies Record<string, unknown>);",
          "export const AllowedByWrappedMeta = meta.story({",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "} as const);",
          "export const TypeAssertionStory = meta.story(<Record<string, unknown>>{",
          "  parameters: { chromatic: { disableSnapshot: false } },",
          "  play: async ({ canvasElement }) => {",
          "    await userEvent.click(within(canvasElement).getByRole('button'));",
          "  },",
          "});",
        ].join("\n"),
        "apps/frontend/src/not-a-story.tsx": [
          "export const NotAStory = {",
          "  play: async () => { await userEvent.click(document.body); },",
          "};",
        ].join("\n"),
      },
    );
    expect(diagnostics.map((d) => d.code)).toEqual([
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
      "devtools(no-chromatic-snapshot-on-play)",
    ]);
    for (const diagnostic of diagnostics) {
      expect(diagnostic.message).toContain("chromaticDisableSnapshot");
    }
  });
});
