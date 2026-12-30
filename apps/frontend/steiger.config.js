import fsd from "@feature-sliced/steiger-plugin";
import { defineConfig } from "steiger";

export default defineConfig([
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- @feature-sliced/steiger-plugin lacks .d.ts declarations under TS type-aware linting
  ...fsd.configs.recommended,
  {
    rules: {
      "fsd/no-higher-level-imports": "error",
      "fsd/no-cross-imports": "error",
      "fsd/no-wildcard-exports": "error",
    },
  },
  {
    files: ["./src/app/**"],
    rules: {
      "fsd/segments-by-purpose": "off",
    },
  },
]);
