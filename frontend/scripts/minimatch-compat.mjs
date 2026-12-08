// Compatibility exports only: all matching uses the pinned upstream v11 engine.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
const load = createRequire(import.meta.url);

let root;
try {
  root = dirname(load.resolve("minimatch/package.json"));
} catch (error) {
  if (error.code === "MODULE_NOT_FOUND") process.exit(0); // --omit=dev
  throw error;
}
if (JSON.parse(readFileSync(join(root, "package.json"))).version !== "11.0.11") {
  throw new Error("Review minimatch compatibility before changing its pinned version");
}
const patches = [
  ["commonjs", "b01e607249f68b4b47d6fbd8776194246021cc59261a0435e683ae1e91b633c2",
    "\n// TierX legacy callable-export compatibility; upstream matching is unchanged.\nObject.assign(exports.minimatch, exports);\nmodule.exports = exports.minimatch;\n"],
  ["esm", "5aebeb3449a38a525bb926dc720683553e867fcbb6760d87eec68bde19f4e81a",
    "\n// TierX legacy default-export compatibility; upstream matching is unchanged.\nexport default minimatch;\n"],
];
// Validate both files before modifying either. Re-running installation is safe.
const checked = patches.map(([kind, expected, suffix]) => {
  const path = join(root, "dist", kind, "index.js");
  const contents = readFileSync(path, "utf8");
  const original = contents.endsWith(suffix) ? contents.slice(0, -suffix.length) : contents;
  if (createHash("sha256").update(original).digest("hex") !== expected) {
    throw new Error(`Unexpected minimatch ${kind} source; refusing compatibility patch`);
  }
  return [path, original + suffix];
});
for (const [path, contents] of checked) writeFileSync(path, contents);
