import { createFromSource } from "fumadocs-core/search/server";

import { buildSearchIndex } from "@/lib/docs-index";
import { source } from "@/lib/source";

export const revalidate = false;

export const { staticGET: GET } = createFromSource(source, {
  buildIndex: buildSearchIndex,
});
