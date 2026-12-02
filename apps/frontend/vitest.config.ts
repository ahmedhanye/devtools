import path from "node:path";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    maxWorkers: 2,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json", "json-summary"],
      reportsDirectory: "./coverage",
      reportOnFailure: true,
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
            storybookScript: "bun run storybook -- --no-open",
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
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        plugins: [
          storybookTest({
            configDir: path.join(import.meta.dirname, ".storybook"),
            storybookScript: "bun run storybook -- --no-open",
            initialGlobals: { theme: "dark" },
          }),
        ],
        test: {
          name: "storybook-dark",
          testTimeout: 30_000,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
