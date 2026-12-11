// What the dashboard serves that is BUILT, not copied: its JavaScript, the talk page's 3D
// renderer, the canvas's A2UI renderer, and the default avatar. A compiled binary carries each one built at release time
// (scripts/build.ts runs every builder below); a checkout builds one on first request. Either
// way it is kept in memory once read, so each is built or read at most once per process.

import { join } from 'node:path'
import { assets, BUDDY_BUNDLE, CANVAS_BUNDLE, EYEBOT_VRM, HIGHLIGHT_BUNDLE, SOURCE_ROOT, UI_BUNDLE, UI_CSS, XTERM_BUNDLE } from '../lib/core/assets.ts'

const js = async (entry: string): Promise<Uint8Array | null> => {
  const res = await Bun.build({
    entrypoints: [join(SOURCE_ROOT, entry)],
    target: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (!res.success || !res.outputs[0]) return null
  return new Uint8Array(await res.outputs[0].arrayBuffer())
}

/**
 * The dashboard's Tailwind CSS (src/ui/tailwind.css): the utility classes src/ui/** uses. Tailwind
 * runs in a child process of its own that ends when it is done, so the daemon never holds it in
 * memory. null when Tailwind is not installed (a checkout installed without dev dependencies):
 * the page then has styles.css alone and most pages look broken, so the build is tried again on
 * the next page load.
 */
async function tailwindCss(): Promise<Uint8Array | null> {
  const cli = join(SOURCE_ROOT, 'node_modules', '@tailwindcss', 'cli', 'dist', 'index.mjs')
  const p = Bun.spawn([process.execPath, cli, '-i', join(SOURCE_ROOT, 'src/ui/tailwind.css'), '--minify'], { cwd: SOURCE_ROOT, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(p.stdout).arrayBuffer(), new Response(p.stderr).text(), p.exited])
  if (code !== 0) throw new Error(`tailwind exited ${code}: ${err.trim().slice(0, 500)}`)
  return new Uint8Array(out)
}

/**
 * Eye-bot as a .vrm, from the code that draws it. three's GLTFExporter reads its own Blob back
 * with a FileReader, which only a browser has; this lends it one for the build and takes it away
 * after. The path is put together at run time, so a compiled binary does not carry three for it.
 */
async function eyebotVrm(): Promise<Uint8Array> {
  const g = globalThis as { FileReader?: unknown }
  const had = 'FileReader' in g
  if (!had) {
    g.FileReader = class {
      result: ArrayBuffer | null = null
      onloadend: (() => void) | null = null
      readAsArrayBuffer(b: Blob) { void b.arrayBuffer().then(r => { this.result = r; this.onloadend?.() }) }
    }
  }
  try {
    const make = (await import(join(SOURCE_ROOT, 'examples', 'buddies', 'eyebot', 'make.ts'))) as typeof import('../../examples/buddies/eyebot/make.ts')
    return new Uint8Array(await make.makeEyebot())
  } finally {
    if (!had) delete g.FileReader
  }
}

/** Each built file (a repository-style path, as a binary names it) and how to build it. */
export const BUILT: Readonly<Record<string, () => Promise<Uint8Array | null>>> = {
  [UI_BUNDLE]: () => js('src/ui/main.tsx'),
  [UI_CSS]: tailwindCss,
  [BUDDY_BUNDLE]: () => js('packages/buddy-sdk/src/three.ts'),
  [CANVAS_BUNDLE]: () => js('src/ui/canvas/a2ui-entry.tsx'),
  [HIGHLIGHT_BUNDLE]: () => js('src/ui/highlight-entry.ts'),
  [XTERM_BUNDLE]: () => js('src/ui/xterm-entry.ts'),
  [EYEBOT_VRM]: eyebotVrm,
}

const cache = new Map<string, Promise<Uint8Array | null>>()

/** A built file: the binary's copy, or built from this checkout. null when it cannot be had. */
export function built(rel: string): Promise<Uint8Array | null> {
  let hit = cache.get(rel)
  if (!hit) {
    const make = BUILT[rel]
    if (!make) throw new Error(`${rel} is not a built file`)
    hit = (assets().has(rel) ? assets().bytes(rel) : make()).catch(e => {
      console.error(`${rel}: ${e instanceof Error ? e.message : e}`)
      return null
    })
    // A failed build is tried again next time; a good one is kept.
    void hit.then(b => { if (!b) cache.delete(rel) })
    cache.set(rel, hit)
  }
  return hit
}
