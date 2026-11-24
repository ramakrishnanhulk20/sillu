import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

const docs = defineDocs({
  dir: "content/docs",
});

/** The docs pages, read from content/docs when the site is built. */
export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});
