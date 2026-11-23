import type { NextConfig } from "next";

// The site is published as plain files (TapeOut's DeWEB serves files, not a server), so every page
// is exported as static HTML and nothing may depend on a server at run time.
const config: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  devIndicators: false,
  // A check build goes to its own folder so it never touches the dev server's files. Unset, the
  // export lands in out/.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default config;
