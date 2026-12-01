import path from "node:path";
import type { StorybookConfig } from "@storybook/nextjs-vite";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: [
    "@storybook/addon-docs",
    "@storybook/addon-themes",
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
        ...existingAlias,
        { find: "#storybook", replacement: storybookAlias },
      ];
    } else {
      viteConfig.resolve.alias = Object.assign(
        { "#storybook": storybookAlias },
        existingAlias,
      );
    }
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
};

export default config;
