// A static export writes the data a page's links pre-load as nested folders, for example
//   docs/faq/__next.docs/$oc$slug/__PAGE__.txt
// while the browser asks for it under one flat name with dots,
//   docs/faq/__next.docs.$oc$slug.__PAGE__.txt
// A server can map one to the other. A host that only serves files cannot, so every pre-load is a
// 404 and each click falls back to a full page load. This writes each nested file again under the
// flat name, so plain file hosting answers both.
//
// Usage: node scripts/flatten-segments.mjs <export folder>. It prints how many files it wrote.
import { copyFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (root === undefined) {
  console.error("flatten-segments: name the export folder");
  process.exit(1);
}

let written = 0;

/** Every file under a `__next.*` folder, copied next to that folder as `<folder>.<path with dots>`. */
function flatten(dir, parent, prefix) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) flatten(full, parent, `${prefix}.${name}`);
    else {
      copyFileSync(full, join(parent, `${prefix}.${name}`));
      written += 1;
    }
  }
}

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (!statSync(full).isDirectory()) continue;
    if (name.startsWith("__next.")) flatten(full, dir, name);
    else if (name !== "_next") walk(full);
  }
}

walk(root);
console.log(`flatten-segments: wrote ${written} pre-load files under flat names in ${root}`);
