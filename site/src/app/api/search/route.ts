import { source } from "@/lib/source";
import { buildSearchIndex } from "@/lib/docs-index";
import { createFromSource } from "fumadocs-core/search/server";

export const revalidate = false;

export const { staticGET: GET } = createFromSource(source, {
  buildIndex: buildSearchIndex,
});
