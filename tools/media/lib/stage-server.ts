// The real dashboard, in a process of its own, on one example machine (stages/<module>.ts):
// started by stage.ts with a clean environment (HOME, PATH and SEEYOURAI_HOME all inside the
// stage's folder), so no bot session's variables, no real home and no real machine reach it.
// Its clock reads the fixed NOW and stands still; no address off loopback answers.
//
//   bun tools/media/lib/stage-server.ts <stage> <folder> <port>

import { plugin } from 'bun'
import { STAGES, type StageDef, type StageName } from '../stages.ts'
import { NOW, pinClock } from './clock.ts'
import { fence, type StageCtx } from './serve-kit.ts'

const [name, root, port] = process.argv.slice(2) as [StageName, string, string]
const def: StageDef = STAGES[name]
if (!def) throw new Error(`no stage ${name}`)

pinClock(NOW)
// A measured time, such as a peer's round trip ("0ms"), comes out the same on every run.
performance.now = () => 0

// Bun cannot change what node:os answers; the places that print the machine's name or the user's
// get the made-up ones. The same trick as examples/demo/kit/serve.ts.
plugin({
  name: 'media-host',
  setup(b) {
    b.onLoad({ filter: /\/src\/.*\.tsx?$/ }, async a => {
      const src = await Bun.file(a.path).text()
      const loader = a.path.endsWith('x') ? 'tsx' : 'ts'
      if (!/\b(osH|h)ostname\(\)|userInfo\(\)\.username/.test(src)) return { contents: src, loader }
      return { contents: src.replace(/\b(osH|h)ostname\(\)/g, JSON.stringify(def.host)).replaceAll('userInfo().username', "'demo'"), loader }
    })
  },
})

fence()
const ctx: StageCtx = { root, port: Number(port), now: NOW, host: def.host, arg: def.arg }
const mod = (await import(`../stages/${def.module ?? name}.ts`)) as { serve(ctx: StageCtx): Promise<void> }
await mod.serve(ctx)
console.log(`READY ${port}`)
