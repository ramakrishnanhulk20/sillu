import { createFromSource } from "fumadocs-core/search/server";
import { source } from "@/lib/docs-source";

// Written once, when the site is built: the docs' search index as a file the browser downloads.
export const dynamic = "force-static";
export const revalidate = false;
export const { staticGET: GET } = createFromSource(source);
