import { defineConfig } from "fumadocs-mdx/config";
import { remarkMdxMermaid, remarkNpm } from "fumadocs-core/mdx-plugins";

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [
      remarkMdxMermaid,
      [remarkNpm, { persist: { id: "package-manager" } }],
    ],
  },
});
