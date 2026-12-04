// Build the live buddy demo for the docs site: docs/assets/buddy/demo.js.
//
//   bun packages/buddy-sdk/demo/build.ts
//
// The docs are built by GitHub's own Pages build, which runs no bun, so the bundle is committed:
// rebuild and commit it whenever the SDK, the sample models or demo/web change. One minified
// browser file with three and three-vrm inside (self-hosted, no CDN). The page is
// docs/buddy-sdk.md; its styles are docs/assets/buddy/demo.css (hand-written, not built).

import { statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..', '..');
const OUT = join(ROOT, 'docs', 'assets', 'buddy');

const r = await Bun.build({
  entrypoints: [join(import.meta.dir, 'web', 'main.ts')],
  outdir: OUT,
  naming: 'demo.js',
  target: 'browser',
  format: 'esm',
  minify: true,
  sourcemap: 'none',
});
if (!r.success) {
  console.error(`buddy demo build failed:\n${r.logs.map(String).join('\n')}`);
  process.exit(1);
}
for (const o of r.outputs) console.log(`built ${relative(ROOT, o.path)}  ${(statSync(o.path).size / 1024).toFixed(0)} KiB`);
