import { createMDX } from "fumadocs-mdx/next";
import type { NextConfig } from "next";

// The lab (src/app/lab/page.lab.tsx) is where a section is reviewed before it joins the site. Only
// the dev server and the local review build (SILLU_LAB=1, set by scripts/site.mjs) include it; the
// published build never does, since storing it on DeWEB would cost gas for a page nobody may see.
const withLab = process.env.NODE_ENV === "development" || process.env.SILLU_LAB === "1";

// The site is published as plain files (TapeOut's DeWEB serves files, not a server), so every page
// is exported as static HTML and nothing may depend on a server at run time.
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  pageExtensions: [...(withLab ? ["lab.tsx"] : []), "mdx", "md", "jsx", "js", "tsx", "ts"],
  images: { unoptimized: true },
  reactStrictMode: true,
  devIndicators: false,
  // The sign-in package can also do Solana and card payments, through add-ons this site does not
  // use and does not install whole. Their names resolve to an empty module instead.
  turbopack: {
    resolveAlias: Object.fromEntries(["@solana-program/system", "@solana-program/token", "@solana-program/memo", "@stripe/stripe-js"].map((name) => [name, "./src/lib/unused.cjs"])),
  },
  // A check build goes to its own folder so it never touches the dev server's files. Unset, the
  // export lands in out/.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

// The docs are MDX files in content/docs, compiled with the rest of the site. Only the one module
// that names that folder is read for it.
const withDocs = createMDX({ macro: { include: ["**/docs-source.ts"] } });

export default withDocs(config);
