import path from "node:path";

import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// @storybook/addon-vitest parses VITEST_STORYBOOK as a boolean (any non-empty
// value except "0" and case-insensitive "false") and forces every
// storybookTest() project sharing a configDir to use `storybook:<configDir>`.
const vitestStorybook = process.env.VITEST_STORYBOOK ?? "";
const isStorybookUi =
  Boolean(vitestStorybook) &&
  vitestStorybook !== "0" &&
  vitestStorybook.toUpperCase() !== "FALSE";

const storybookContextOptions = {
  timezoneId: "UTC",
  locale: "en-US",
  reducedMotion: "reduce",
} as const;

export default defineConfig({
  test: {
    maxWorkers: 2,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json", "json-summary"],
      reportsDirectory: "./coverage",
      reportOnFailure: true,
      thresholds: {
        lines: 95,
        functions: 95,
        branches: 90,
      },
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/*.stories.{ts,tsx}",
        "src/app/**/*.next.{ts,tsx}",
        ".storybook/**",
        "**/dist/**",
        "**/.next/**",
        "steiger.config.js",
        "vitest.setup.ts",
      ],
    },
    projects: [
      {
        plugins: [react()],
        resolve: {
          alias: {
            "@": path.resolve(import.meta.dirname, "./src"),
            "#storybook": path.resolve(import.meta.dirname, "./.storybook"),
          },
        },
        test: {
          name: "unit",
          environment: "happy-dom",
          globals: true,
          setupFiles: ["./vitest.setup.ts"],
          include: [
            "src/**/*.{test,spec}.ts",
            ".storybook/**/*.{test,spec}.ts",
          ],
        },
      },
      {
        plugins: [
          storybookTest({
            configDir: path.join(import.meta.dirname, ".storybook"),
            storybookScript: "bun run storybook",
          }),
        ],
        test: {
          name: "storybook",
          // Kept for Fallow's Vitest plugin to classify stories as test entry points (CRAP estimation);
          // @storybook/addon-vitest discovers stories from .storybook/main.ts.
          include: ["src/**/*.stories.{ts,tsx}"],
          testTimeout: 30_000,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ contextOptions: storybookContextOptions }),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      ...(isStorybookUi
        ? []
        : [
            {
              plugins: [
                storybookTest({
                  configDir: path.join(import.meta.dirname, ".storybook"),
                  storybookScript: "bun run storybook",
                  initialGlobals: { theme: "dark" },
                }),
              ],
              test: {
                name: "storybook-dark",
                testTimeout: 30_000,
                browser: {
                  enabled: true,
                  headless: true,
                  provider: playwright({
                    contextOptions: storybookContextOptions,
                  }),
                  instances: [{ browser: "chromium" as const }],
                },
              },
            },
          ]),
    ],
  },
});
