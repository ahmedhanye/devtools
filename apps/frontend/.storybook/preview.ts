import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/jetbrains-mono";
import addonA11y from "@storybook/addon-a11y";
import addonDocs from "@storybook/addon-docs";
import addonVitest from "@storybook/addon-vitest";
import { definePreview } from "@storybook/nextjs-vite";
import addonPseudoStates from "storybook-addon-pseudo-states";
import { INITIAL_VIEWPORTS } from "storybook/viewport";

import { setDefaultTimestampTimeZone } from "../src/entities/lighthouse-run";

import "../src/app/globals.css";
import { ShellDocsContainer } from "./docs-container";
import { STORYBOOK_VIEWPORTS, themeModes } from "./modes";
import { withPreviewTheme } from "./preview-theme";

import "./storybook.css";

setDefaultTimestampTimeZone("UTC");

export default definePreview({
  addons: [addonDocs(), addonA11y(), addonVitest(), addonPseudoStates()],
  tags: ["autodocs"],
  globalTypes: {
    theme: {
      name: "Theme",
      description: "Component preview theme",
      toolbar: {
        icon: "paintbrush",
        items: [
          { value: "light", icon: "sun", title: "Light" },
          { value: "dark", icon: "moon", title: "Dark" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: "light",
  },
  decorators: [withPreviewTheme],
  parameters: {
    backgrounds: {
      disable: true,
    },
    chromatic: {
      diffThreshold: 0.063,
      pauseAnimationAtEnd: true,
      prefersReducedMotion: "reduce",
      modes: themeModes,
    },
    nextjs: {
      appDirectory: true,
    },
    layout: "padded",
    controls: {
      expanded: true,
      sort: "requiredFirst",
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    viewport: {
      options: {
        ...STORYBOOK_VIEWPORTS,
        ...INITIAL_VIEWPORTS,
      },
    },
    docs: {
      container: ShellDocsContainer,
      toc: true,
    },
    a11y: {
      test: "error",
      options: {
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
        },
      },
    },
  },
});
