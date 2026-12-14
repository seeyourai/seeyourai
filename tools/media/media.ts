// bun run media                       every picture in docs/media
// bun run media home-desktop talk     just these scenes (a stage's name: every scene on it)
// bun run media --list                what there is, and what is not made here
// bun run media --check-churn [base]  pictures changed against base (origin/main) only in their bytes
//
// Each scene runs on made-up data (an example machine with made-up bots, or the docs' own buddy
// demo), in headless Chrome, with the clock fixed. A new picture replaces the old only when it
// looks different (lib/compare.ts); otherwise the old file is left as it is.

import { copyFileSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { checkChurn } from './lib/churn.ts'
import { compareRgba, decodeWebp, describe, dwebp, toPam } from './lib/compare.ts'
import { STAGES, type StageName } from './stages.ts'
import { SKIPPED, scenes } from './scenes.ts'
import type { PageOpts, Scene, SceneEnv } from './scene-kit.ts'

const REPO = resolve(import.meta.dir, '../..')
const MEDIA = join(REPO, 'docs/media')
const args = process.argv.slice(2)

if (args[0] === '--check-churn') process.exit(checkChurn(REPO, args[1]) ? 1 : 0)
if (args.includes('--list') || args.includes('-h') || args.includes('--help')) {
  let stage = ''
  for (const s of scenes) {
    if (s.stage !== stage) console.log(`\n${(stage = s.stage)}: ${s.stage === 'docs' ? "the docs' buddy demo" : STAGES[s.stage].about}`)
    console.log(`  ${s.file.padEnd(38)} ${s.about}`)
  }
  console.log('\nNot made here:')
  for (const [f, why] of Object.entries(SKIPPED)) console.log(`  ${f.padEnd(38)} ${why}`)
  process.exit(0)
}

/** A scene by name, and every scene of a stage by the stage's name. */
const pick = (a: string): Scene[] => scenes.filter(s => s.name === a || s.stage === a)
const unknown = args.filter(a => !pick(a).length)
if (unknown.length) {
  console.error(`no such scene or stage: ${unknown.join(', ')} (bun run media --list)`)
  process.exit(1)
}
const chosen = args.length ? scenes.filter(s => args.some(a => pick(a).includes(s))) : scenes

const { hardwareLeaks, leaks, pathLeaks, realHardware } = await import('../../examples/demo/kit/check.ts')
const REAL_HARDWARE = await realHardware()
const { launch, openPage, settle } = await import('./lib/browser.ts')
const { NOW } = await import('./lib/clock.ts')
const { serveDocs } = await import('./lib/docs-server.ts')
const { cwebp, encodeWebp } = await import('./lib/encode.ts')
const { MEDIA_DIR, startStage } = await import('./lib/stage.ts')
cwebp() // fail before anything starts
dwebp()

/** What a picture must not show: anything of this machine, or a temp path. The example tailnet
 *  addresses (100.64.0.x) are made up. */
async function check(page: Page, name: string, isStagePath?: (path: string) => boolean): Promise<void> {
  // The markup and the whole rendered text (a terminal line may only be in one of them).
  const html = await page.evaluate(() => document.documentElement.outerHTML).catch(() => '')
  const shown = await page.evaluate(() => document.body.innerText).catch(() => '')
  const text = `${html}\n${shown}`
  const bad = leaks(text).filter(l => !/^private address 100\.64\.0\.\d+$/.test(l))
  bad.push(...pathLeaks(text, [MEDIA_DIR, (() => { try { return realpathSync(MEDIA_DIR) } catch { return MEDIA_DIR } })()], isStagePath))
  bad.push(...hardwareLeaks(text, REAL_HARDWARE))
  if (bad.length) throw new Error(`${name}: the page shows private data:\n  ${[...new Set(bad)].join('\n  ')}`)
}

/** SEEYOURAI_MEDIA_DIFF=<folder>: for each picture that changed, where it changed, in red. */
const DIFF = process.env.SEEYOURAI_MEDIA_DIFF

/** Write the picture, unless it looks the same as the one there. */
function save(png: Uint8Array, out: string, maxChanged?: number): string {
  const webp = encodeWebp(png)
  if (existsSync(out)) {
    const [a, b] = [decodeWebp(out), decodeWebp(webp)]
    const diff = DIFF ? new Uint8Array(a.data.length) : undefined
    const v = compareRgba(a, b, diff, maxChanged)
    if (v.same) return 'unchanged'
    if (DIFF && diff && v.differ < 1) {
      mkdirSync(DIFF, { recursive: true })
      const pam = join(DIFF, `${basename(out)}.pam`)
      writeFileSync(pam, toPam({ width: a.width, height: a.height, data: diff }))
      Bun.spawnSync([cwebp(), '-quiet', '-lossless', pam, '-o', join(DIFF, basename(out))])
      rmSync(pam)
      copyFileSync(out, join(DIFF, `${basename(out, '.webp')}.before.webp`))
    }
    writeFileSync(`${out}.part`, webp)
    renameSync(`${out}.part`, out)
    return describe(v)
  }
  writeFileSync(`${out}.part`, webp)
  renameSync(`${out}.part`, out)
  return 'new'
}

// One stage at a time, in the order the scenes first name them.
const order = [...new Set(chosen.map(s => s.stage))]
const t0 = performance.now()
let browser: Browser | null = null
const failed: string[] = []
try {
  browser = await launch()
  for (const name of order) {
    const here = chosen.filter(s => s.stage === name)
    let url = ''
    let hostUrl = ''
    let isStagePath: ((path: string) => boolean) | undefined
    let stop: () => void | Promise<void> = () => {}
    try {
      if (name === 'docs') {
        const d = serveDocs()
        url = hostUrl = d.url
        stop = d.stop
      } else {
        const st = await startStage(name as StageName)
        url = st.url
        hostUrl = `http://${STAGES[name as StageName].host}:${st.port}`
        isStagePath = st.isHomePath
        stop = st.stop
      }
    } catch (e) {
      for (const s of here) failed.push(s.name)
      console.error(`${name}: ${(e as Error).message}`)
      continue
    }
    try {
      for (const scene of here) {
        const t = performance.now()
        const pages: Page[] = []
        const env: SceneEnv = {
          url,
          hostUrl,
          settle,
          page: async (o: PageOpts) => {
            const p = await openPage(browser!, {
              width: o.width, height: o.height, scale: o.scale, phone: o.phone, storage: o.storage, motion: o.motion, init: o.init,
              ...(o.clock === 'paused' ? { pausedTime: NOW, stillCss: false } : o.clock === 'running' ? { runningTime: NOW } : { fixedTime: NOW }),
            })
            pages.push(p)
            // A page opened by an example machine's name is not "this computer": the dashboard judges it by the address a
            // front proxy saw. Say it is a tailnet peer, as Tailscale Serve would, or the dashboard refuses it.
            if (hostUrl && o.url.startsWith(hostUrl)) await p.context().setExtraHTTPHeaders({ 'x-forwarded-for': '100.64.0.7' })
            for (const glob of o.hold ?? []) await p.route(glob, () => {}) // never answered
            for (const [glob, body] of Object.entries(o.answer ?? {})) await p.route(glob, async r => { if (typeof body === 'function') { const real = await r.fetch(); return r.fulfill({ response: real, json: body(await real.json()) }) } const e = body as { __status?: number; body?: unknown } | null; return e && typeof e.__status === 'number' ? r.fulfill({ status: e.__status, json: e.body }) : r.fulfill({ json: body }) })
            if (o.url !== 'about:blank') await p.goto(o.url)
            return p
          },
        }
        try {
          const png = await scene.shoot(env)
          for (const p of pages) if (p.url() !== 'about:blank') await check(p, scene.name, isStagePath)
          const said = save(png, join(MEDIA, scene.file), scene.maxChanged)
          console.log(`${scene.file.padEnd(38)} ${said.padEnd(28)} ${((performance.now() - t) / 1000).toFixed(1)}s`)
        } catch (e) {
          failed.push(scene.name)
          console.error(`${scene.file.padEnd(38)} FAILED: ${(e as Error).message}`)
        } finally {
          for (const p of pages) await p.context().close().catch(() => {})
        }
      }
    } finally {
      await stop()
    }
  }
} finally {
  await browser?.close()
}
console.log(`\n${chosen.length - failed.length} of ${chosen.length} in ${((performance.now() - t0) / 1000).toFixed(0)}s${failed.length ? `; failed: ${failed.join(', ')}` : ''}`)
process.exit(failed.length ? 1 : 0)
