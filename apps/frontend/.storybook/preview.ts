import type { Preview } from "@storybook/nextjs-vite";
import { INITIAL_VIEWPORTS } from "storybook/viewport";
import { ShellDocsContainer } from "./docs-container";
import { withPreviewTheme } from "./preview-theme";
import "./patches/next-layout-router";
import "../src/app/globals.css";
import "./storybook.css";

const preview: Preview = {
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
      options: INITIAL_VIEWPORTS,
    },
    docs: {
      container: ShellDocsContainer,
      toc: true,
    },
    options: {
      storySort: {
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
};

export default preview;
