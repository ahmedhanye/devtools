import path from "node:path";

import { defineMain } from "@storybook/nextjs-vite/node";

export default defineMain({
  stories: ["../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: [
    "@storybook/addon-docs",
    "@storybook/addon-a11y",
    "@storybook/addon-vitest",
    "storybook-addon-pseudo-states",
  ],
  framework: {
    name: "@storybook/nextjs-vite",
    options: {},
  },
  viteFinal(viteConfig) {
    const storybookAlias = path.resolve(import.meta.dirname);
    const existingAlias = viteConfig.resolve?.alias;
    viteConfig.resolve ??= {};
    if (Array.isArray(existingAlias)) {
      viteConfig.resolve.alias = [
        ...(existingAlias as Array<{
          find: string | RegExp;
          replacement: string;
        }>),
        { find: "#storybook", replacement: storybookAlias },
      ];
    } else {
      viteConfig.resolve.alias = Object.assign(
        { "#storybook": storybookAlias },
        existingAlias,
      );
    }
    viteConfig.optimizeDeps ??= {};
    viteConfig.optimizeDeps.include = [
      ...(viteConfig.optimizeDeps.include ?? []),
      "storybook/theming",
      "storybook/test",
      "@storybook/addon-docs/blocks",
      "@base-ui/react",
      "@tanstack/react-query",
      "cmdk",
      "lucide-react",
      "recharts",
    ];
    return viteConfig;
  },
  core: {
    disableTelemetry: true,
    disableWhatsNewNotifications: true,
  },
  features: {
    componentsManifest: true,
    sidebarOnboardingChecklist: false,
    menuOnboardingChecklist: false,
  },
  storySorts: [
    {
      method: "alphabetical",
      order: [
        "App",
        "Pages",
        "Features",
        "Entities",
        "Shared",
        ["Blocks", "Shadcn"],
      ],
    },
  ],
});
