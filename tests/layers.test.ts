// The three layers stay apart (docs/LAYERS.md). src/lib/core imports only itself; src/brain imports
// only src/brain and src/lib/core; src/link imports only src/link, src/brain and src/lib/core. Everything
// else may import anything. Every kind of import counts: static, type-only, re-export and dynamic
// import() with a literal path. A path worked out at run time cannot be checked, so these folders may not
// have one. Built-ins and npm packages are fine. There is no allow-list.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import ts from 'typescript'

const ROOT = join(import.meta.dir, '..')

type Layer = 'core' | 'brain' | 'link' | 'rest'

/** Which layer a repo-relative path is in. */
export function layerOf(path: string): Layer {
  const p = path.split('\\').join('/')
  if (p.startsWith('src/lib/core/')) return 'core'
  if (p.startsWith('src/brain/')) return 'brain'
  if (p.startsWith('src/link/')) return 'link'
  return 'rest'
}

const MAY: Record<Exclude<Layer, 'rest'>, Layer[]> = {
  core: ['core'],
  brain: ['brain', 'core'],
  link: ['link', 'brain', 'core'],
}

/** Every module path a file's text imports, as TypeScript itself reads them: static, type-only, side-effect, re-export, require and literal import(). */
export function importsOf(text: string): string[] {
  return ts.preProcessFile(text, true, true).importedFiles.map(f => f.fileName)
}

/** Ways to load code that no reader can follow: a path put together at run time, or a resolver. */
export function hiddenImports(text: string): string[] {
  return [
    /\bimport\s*\(\s*(?!\s|['"`])[^)\n]*/g, // import(path)
    /\b(?:import|require)\s*\(\s*(?:`[^`]*\$\{[^`]*`|(['"`])[^'"`\n]*\1\s*\+)/g, // import(`./${name}.ts`), import('./' + name)
    /\brequire\s*\(\s*(?!\s|['"`])[^)\n]*/g, // require(path)
    /\bimport\.meta\.resolve\b|\brequire\.resolve\b|\bcreateRequire\b/g,
    /\bnew URL\(\s*['"`]\.{1,2}\//g,
  ].flatMap(re => [...text.matchAll(re)].map(m => m[0]))
}

/** The repo-relative file a relative specifier from `from` points at, or null for packages and built-ins. */
export function resolveFrom(from: string, spec: string, exists: (p: string) => boolean = p => existsSync(join(ROOT, p))): string | null {
  if (spec.startsWith('/') || spec.startsWith('file:')) return spec
  if (!spec.startsWith('.')) return null
  const base = normalize(join(dirname(from), spec.split(/[?#]/)[0]!))
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (exists(c) && /\.\w+$/.test(c)) return c
  }
  return base
}

/** Every broken rule in one file, as "file -> file". */
export function violations(file: string, text: string, exists?: (p: string) => boolean): string[] {
  const from = layerOf(file)
  if (from === 'rest') return []
  const out = hiddenImports(text).map(h => `${file} -> cannot be checked: ${h}`)
  for (const spec of importsOf(text)) {
    const target = resolveFrom(file, spec, exists)
    if (target === null) continue
    if (!MAY[from].includes(layerOf(target))) out.push(`${file} -> ${target}`)
  }
  return out
}

function walk(dir: string): string[] {
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return []
  const out: string[] = []
  for (const name of readdirSync(abs)) {
    const rel = join(dir, name)
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...walk(rel))
    else if (/\.[cm]?[jt]sx?$/.test(name)) out.push(rel)
  }
  return out
}

/** Tarjan's strongly connected components of a graph: each with more than one node is a circle. */
function circlesIn(edges: ReadonlyMap<string, readonly string[]>): string[][] {
  let next = 0
  const index = new Map<string, number>(), low = new Map<string, number>(), stack: string[] = [], onStack = new Set<string>()
  const circles: string[][] = []
  const visit = (v: string): void => {
    index.set(v, next); low.set(v, next++); stack.push(v); onStack.add(v)
    for (const w of edges.get(v) ?? []) {
      if (!edges.has(w)) continue
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)) }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
    }
    if (low.get(v) !== index.get(v)) return
    const c: string[] = []
    for (let w = stack.pop()!; ; w = stack.pop()!) { onStack.delete(w); c.push(w); if (w === v) break }
    if (c.length > 1) circles.push(c.sort())
  }
  for (const v of edges.keys()) if (!index.has(v)) visit(v)
  return circles
}

describe('layers', () => {
  test('the test catches what it should', () => {
    const none = () => false
    const bad = [
      "import { a } from '../lib/bot/x.ts'",
      "import type { B } from '../lib/bot/y.ts'",
      "export { c } from '../commands/z.ts'",
      "export * from '../lib/jobs/w.ts'",
      "const m = await import('../lib/bot/v.ts')",
      "import '../lib/side.ts'",
      "const glob = '**/*.ts' // a string that looks like the start of a comment",
      "const text = 'a //b'; import { h } from '../lib/bot/hidden.ts' /* end */",
      "type Q = import('../lib/bot/q.ts').Q",
    ].join('\n')
    expect(violations('src/brain/demo.ts', bad, none).sort()).toEqual([
      'src/brain/demo.ts -> src/lib/bot/x.ts',
      'src/brain/demo.ts -> src/lib/bot/y.ts',
      'src/brain/demo.ts -> src/commands/z.ts',
      'src/brain/demo.ts -> src/lib/jobs/w.ts',
      'src/brain/demo.ts -> src/lib/side.ts',
      'src/brain/demo.ts -> src/lib/bot/v.ts',
      'src/brain/demo.ts -> src/lib/bot/hidden.ts',
      'src/brain/demo.ts -> src/lib/bot/q.ts',
    ].sort())
    for (const hidden of [
      'await import(path)',
      'await import(`../lib/${name}.ts`)',
      "await import('../lib/' + name)",
      'require(path)',
      "import.meta.resolve('../lib/bot/x.ts')",
      "createRequire(import.meta.url)('../lib/bot/x.ts')",
      "new URL('../lib/bot/x.ts', import.meta.url)",
      "import { a } from '/somewhere/x.ts'",
    ]) expect(violations('src/brain/demo.ts', hidden, none), hidden).not.toEqual([])
    const fine = [
      "import { a } from './other.ts'",
      "import { b } from '../lib/core/paths.ts'",
      "import { readFileSync } from 'node:fs'",
      "import { test } from 'bun:test'",
      "// import { x } from '../lib/bot/in-a-comment.ts'",
    ].join('\n')
    expect(violations('src/brain/demo.ts', fine, none)).toEqual([])
    // link may use brain; core may not; brain may not use link.
    expect(violations('src/link/demo.ts', "import { a } from '../brain/x.ts'", none)).toEqual([])
    expect(violations('src/lib/core/demo.ts', "import { a } from '../../brain/x.ts'", none)).toEqual(['src/lib/core/demo.ts -> src/brain/x.ts'])
    expect(violations('src/brain/demo.ts', "import type { L } from '../link/x.ts'", none)).toEqual(['src/brain/demo.ts -> src/link/x.ts'])
    expect(violations('src/commands/demo.ts', "import { a } from '../lib/bot/x.ts'", none)).toEqual([])
  })

  test('core, brain and link import only what they may', () => {
    const bad: string[] = []
    for (const dir of ['src/lib/core', 'src/brain', 'src/link']) {
      const files = walk(dir)
      // A renamed folder must not pass by being empty.
      expect(files.length, dir).toBeGreaterThan(3)
      for (const f of files) bad.push(...violations(f, readFileSync(join(ROOT, f), 'utf8')))
    }
    expect(bad).toEqual([])
  })

  test('nothing outside the UI imports the UI: it talks to the rest over the dashboard API', () => {
    const bad: string[] = []
    for (const f of walk('src').filter(f => !f.startsWith('src/ui/'))) {
      for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
        const target = resolveFrom(f, spec)
        if (target?.startsWith('src/ui/')) bad.push(`${f} -> ${target}`)
      }
    }
    expect(bad).toEqual([])
  })

  // A module is a folder with a front door: index.ts, for everyone. app.ts is its screens, commands and checks, for the
  // program that puts the pieces together (`wiring`). Nothing else in the folder may be imported from outside.
  // `doors`: more public files than index.ts, for a module whose callers need more than one object (calendar's form pieces).
  const MODULES: Record<string, { wiring: string[]; doors?: string[] }> = {
    calendar: { wiring: [], doors: ['form.ts'] },
    mail: { doors: ['mailbox.ts', 'ownership.ts', 'address.ts'], wiring: ['src/cli/talk.ts', 'src/cli/mail-cli.ts', 'src/commands/agent-chores.ts', 'src/commands/web-routes.ts'] },
    owner: { wiring: [] },
    chat: { wiring: ['src/cli/dashboard.ts', 'src/cli/index-cli.ts', 'src/cli/internal.ts', 'src/cli/talk.ts', 'src/commands/daemon.ts', 'src/notifications/notify-routes.ts', 'src/commands/web-routes.ts'], doors: ['view.ts', 'reply-fallback.ts'] },
    clock: { wiring: ['src/cli/tick-cli.ts', 'src/commands/web-routes.ts', 'src/commands/activity.ts'], doors: ['gap-text.ts'] },
    schedules: { wiring: ['src/cli/internal.ts', 'src/commands/tick.ts', 'src/commands/agent-chores.ts', 'src/commands/web-routes.ts'], doors: ['names.ts', 'commands.ts'] },
    plan: { wiring: ['src/cli/internal.ts', 'src/cli/tick-cli.ts', 'src/commands/insight-routes.ts', 'src/workers/job-start.ts'], doors: ['view.ts', 'cost.ts', 'commands.ts'] },
    update: { wiring: ['src/cli/machine.ts', 'src/commands/web-routes.ts'] },
    'brain-care': { wiring: ['src/cli/bot-config.ts', 'src/cli/dashboard.ts', 'src/cli/dream.ts', 'src/cli/memory-inbox.ts', 'src/cli/setup-cli.ts', 'src/cli/workers.ts', 'src/commands/machine-check.ts', 'src/commands/setup-routes.ts', 'src/commands/web-routes.ts', 'src/workers/job-cli.ts', 'src/workers/job-routes-owner.ts'], doors: ['inbox.ts'] },
    journal: { wiring: ['src/cli/bot-config.ts', 'src/cli/dashboard.ts', 'src/cli/journal-cli.ts', 'src/new-agent/provision.ts'], doors: ['run.ts'] },
    exposure: { wiring: ['src/commands/bot-admin-routes.ts', 'src/commands/tick.ts'], doors: ['view.ts'] },
    portal: { wiring: ['src/cli/dashboard.ts', 'src/cli/portal.ts'] },
    'keep-tailscale': { wiring: ['src/commands/bot-admin-routes.ts'], doors: ['view.ts'] },
    insights: { wiring: ['src/commands/daemon.ts', 'src/commands/web-routes.ts'], doors: ['view.ts'] },
    backup: { wiring: [] },
    pictures: { wiring: ['src/cli/picture-cli.ts', 'src/commands/web-routes.ts'], doors: ['view.ts'] },
    service: { wiring: ['src/cli.ts', 'src/cli/bot-manage.ts', 'src/cli/context.ts', 'src/cli/dashboard.ts', 'src/cli/machine.ts', 'src/cli/setup.ts', 'src/cli/tick-cli.ts', 'src/cli/workers.ts', 'src/commands/bot-admin-routes.ts', 'src/commands/daemon.ts', 'src/commands/web-routes.ts', 'src/update/daemon.ts'], doors: ['ask-daemon.ts'] },
    agents: { wiring: ['src/cli/bot-config.ts', 'src/cli/fleet.ts', 'src/commands/activity.ts', 'src/commands/bot-admin-routes.ts', 'src/commands/insight-routes.ts', 'src/commands/web-routes.ts'], doors: ['names.ts', 'view.ts', 'keys.ts'] },
    'agent-settings': { wiring: ['src/commands/bot-admin-routes.ts'], doors: ['defaults.ts', 'launch.ts', 'view.ts'] },
    'new-agent': { wiring: ['src/cli/apps.ts'], doors: ['view.ts'] },
    host: { wiring: ['src/cli/maintainer-cli.ts', 'src/cli/internal.ts', 'src/cli/machine.ts', 'src/cli/setup.ts', 'src/cli/dashboard.ts', 'src/commands/bot-admin-routes.ts', 'src/commands/daemon.ts'], doors: ['view.ts', 'folder.ts', 'proposals.ts', 'launch-file.ts', 'raise.ts'] },
    reminders: { wiring: ['src/cli/internal.ts', 'src/commands/web-routes.ts'], doors: ['view.ts'] },
    history: { wiring: ['src/commands/web-routes.ts'] },
    reports: { wiring: ['src/commands/web-routes.ts'], doors: ['view.ts'] },
    skills: { wiring: ['src/cli/skills-cli.ts', 'src/cli/dashboard.ts', 'src/commands/bot-admin-routes.ts'], doors: ['view.ts'] },
    'ai-setup': { wiring: ['src/cli/setup.ts', 'src/cli/setup-cli.ts', 'src/commands/setup-routes.ts', 'src/commands/web-routes.ts', 'src/commands/agent-chores.ts'], doors: ['view.ts', 'validate.ts', 'auth-state.ts'] },
    session: {
      wiring: ['src/cli/internal.ts', 'src/cli/bot-session.ts', 'src/cli/bot-config.ts', 'src/cli/tick-cli.ts', 'src/commands/tick.ts', 'src/commands/agent-chores.ts', 'src/commands/daemon.ts', 'src/commands/bot-admin-routes.ts', 'src/commands/insight-routes.ts', 'src/commands/sync-context.ts'],
      doors: ['view.ts', 'control.ts'],
    },
    screen: { wiring: ['src/cli/internal.ts'], doors: ['look.ts', 'turn.ts', 'session-notes.ts'] },
    harness: { wiring: ['src/cli/internal.ts', 'src/cli/sdk-config.ts', 'src/commands/sdk-routes.ts'], doors: ['view.ts', 'which.ts', 'run.ts'] },
    canvas: { wiring: ['src/chat/ws.ts', 'src/commands/web-routes.ts'] },
    buzz: { wiring: ['src/cli/internal.ts'], doors: ['commands.ts'] },
    board: { wiring: ['src/commands/daemon.ts', 'src/commands/mcp.ts', 'src/computers/services.ts', 'src/commands/web-routes.ts', 'src/migrations/005-card-usage-backfill.ts'], doors: ['view.ts', 'commands.ts'] },
    permissions: { wiring: ['src/commands/web-routes.ts'], doors: ['log.ts'] },
    computers: { wiring: ['src/commands/daemon.ts', 'src/commands/web-routes.ts'], doors: ['address.ts', 'view.ts'] },
    notifications: { wiring: ['src/commands/daemon.ts', 'src/commands/web-routes.ts'], doors: ['view.ts'] },
    voice: { wiring: ['src/cli/setup.ts', 'src/commands/daemon.ts', 'src/commands/machine-check.ts', 'src/commands/web-routes.ts'] },
    channels: { wiring: ['src/cli/setup.ts', 'src/commands/bot-admin-routes.ts'], doors: ['command.ts', 'view.ts', 'launch.ts'] },
    telegram: { wiring: ['src/commands/bot-admin-routes.ts', 'src/commands/daemon.ts'] },
    browser: { wiring: ['src/commands/daemon.ts', 'src/commands/web-routes.ts'], doors: ['commands.ts'] },
    access: { wiring: ['src/cli.ts', 'src/cli/auth.ts', 'src/cli/bot-manage.ts', 'src/cli/dashboard.ts', 'src/cli/owner-terminal.ts', 'src/cli/people.ts', 'src/cli/portal.ts', 'src/cli/workers.ts', 'src/commands/daemon.ts', 'src/commands/web-routes.ts'], doors: ['view.ts'] },
    workers: { wiring: ['src/cli/workers.ts','src/cli/setup.ts','src/cli/dashboard.ts','src/cli/machine.ts','src/cli/internal.ts','src/commands/daemon.ts','src/commands/web-routes.ts','src/commands/work-queue.ts','src/commands/bot-admin-routes.ts'], doors: ['view.ts', 'enrolled.ts', 'job-caller.ts'] },
    instances: { wiring: ['src/cli/talk.ts', 'src/cli/workers.ts', 'src/cli/bot-session.ts', 'src/commands/daemon.ts', 'src/commands/web-routes.ts'], doors: ['view.ts'] },
  }

  test('a module is used only through its front door', () => {
    const bad: string[] = []
    for (const f of walk('src')) {
      for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
        const [, name, file] = /^src\/([^/]+)\/(.+)$/.exec(resolveFrom(f, spec) ?? '') ?? []
        const mod = MODULES[name ?? '']
        if (!mod || f.startsWith(`src/${name}/`) || file === 'index.ts' || mod.doors?.includes(file ?? '')) continue
        if (file === 'app.ts' && mod.wiring.includes(f)) continue
        bad.push(`${f} -> src/${name}/${file}`)
      }
    }
    expect(bad).toEqual([])
  })

  // The parts load in layers. A part is one door of a module (index.ts, app.ts, or one in `doors`) with the files of the module that
  // only it reaches; a file outside a module is a part of its own. An import counts when it is still there when the program runs:
  // Bun's own reader drops `import type` and names never used, as staticGraph in tests/cli-load.test.ts does. Two parts that load
  // each other make every user of one load both, and can fail at start ("Cannot access X before initialization").
  // Each circle still here, as its parts in order, with why it stays. None now.
  const CIRCLES_LEFT: { parts: string[]; why: string }[] = []
  // Two files of one module that load each other, with why they stay.
  const FILE_CIRCLES_LEFT: { files: string[]; why: string }[] = [
    {
      files: ['src/chat/edits.ts', 'src/chat/reactions.ts'],
      why: 'The talk SDK bundles reactions.ts (packages/talk-sdk/release.ts SDK_SOURCES) and not edits.ts. Moving isMessageId to edits.ts would put edits.ts in the SDK.',
    },
  ]

  test('no two parts load each other, except the circles listed', () => {
    const scanners = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }
    const files = walk('src').filter(f => /\.tsx?$/.test(f) && !f.startsWith('src/ui/'))
    const deps = new Map(files.map(f => [f, scanners[f.endsWith('x') ? 'tsx' : 'ts'].scan(readFileSync(join(ROOT, f), 'utf8')).imports
      .filter(i => i.kind === 'import-statement' && i.path.startsWith('.')).map(i => resolveFrom(f, i.path)!)]))
    // Which door reaches each file of a module, inside the module and stopping at its other doors.
    const doorOf = new Map<string, string>()
    const owners = new Map<string, Set<string>>()
    for (const [name, m] of Object.entries(MODULES)) {
      for (const door of ['index.ts', 'app.ts', ...(m.doors ?? [])].map(d => `src/${name}/${d}`).filter(d => deps.has(d))) doorOf.set(door, door)
    }
    for (const door of doorOf.keys()) {
      const dir = `${dirname(door)}/`
      const reach = (f: string): void => {
        if (!f.startsWith(dir) || (f !== door && doorOf.has(f)) || owners.get(f)?.has(door)) return
        owners.set(f, (owners.get(f) ?? new Set()).add(door))
        for (const t of deps.get(f) ?? []) reach(t)
      }
      reach(door)
    }
    // A module's file that no door reaches belongs with its app.ts: only the program's wiring may use it.
    const partsOf = (f: string): string[] => {
      const mod = /^src\/([^/]+)\//.exec(f)?.[1]
      return owners.has(f) ? [...owners.get(f)!] : mod && MODULES[mod] ? [`src/${mod}/app.ts`] : [f]
    }
    const edges = new Map<string, Map<string, string>>()
    for (const [f, ts] of deps) {
      for (const t of ts) {
        if (!deps.has(t)) continue
        for (const a of partsOf(f)) {
          for (const b of partsOf(t)) {
            if (a === b || owners.get(t)?.has(a)) continue
            const out = edges.get(a) ?? new Map<string, string>()
            if (!out.has(b)) out.set(b, `${f} -> ${t}`)
            edges.set(a, out)
          }
        }
      }
    }
    const circles = circlesIn(new Map([...edges].map(([a, out]) => [a, [...out.keys()]])))
    // A circle, with one import for each step inside it, so a failure says which import to change.
    const shown = circles.map(c => c.flatMap(a => [...edges.get(a)!].filter(([b]) => c.includes(b)).map(([, why]) => why)).sort())
    expect(circles.length, shown.map(s => s.join('\n')).join('\n\n')).toBe(CIRCLES_LEFT.length)
    expect(circles.map(c => c.join(' ')).sort()).toEqual(CIRCLES_LEFT.map(c => [...c.parts].sort().join(' ')).sort())
    // The check finds a circle when there is one: the doors are many and the graph is large, so an empty result must not come from an empty graph.
    expect(doorOf.size).toBeGreaterThan(60)
    expect([...edges.values()].reduce((n, m) => n + m.size, 0)).toBeGreaterThan(1000)
    // Inside a module too, no two files load each other, except these.
    expect(circlesIn(deps)).toEqual(FILE_CIRCLES_LEFT.map(c => [...c.files].sort()))
  })

  test('the dashboard page reaches no file that needs node: it runs in a browser', () => {
    const from = new Map<string, string | null>(walk('src/ui').filter(f => !f.includes('.built.')).map(f => [f, null]))
    const found: string[] = []
    for (const [f] of from) { // grows while it is read
      const text = readFileSync(join(ROOT, f), 'utf8')
      const specs = importsOf(text)
      if (!f.startsWith('src/ui/') && specs.some(s => s.startsWith('node:') || s === 'bun')) {
        const way = [f]
        for (let p = from.get(f); p; p = from.get(p)) way.unshift(p)
        found.push(way.slice(-4).join(' -> '))
      }
      for (const spec of specs) {
        const to = resolveFrom(f, spec)
        if (to && !from.has(to)) from.set(to, f)
      }
    }
    expect(found).toEqual([])
  })

  // Each AI program is one folder that implements src/harness/adapter.ts. What two of them need is in shared/, so one can be changed or
  // taken out without a look at the others.
  test('no AI program uses the folder of another, and shared/ uses none', () => {
    const programs = readdirSync(join(ROOT, 'src/harness'), { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== 'shared').map(d => d.name)
    expect(programs.sort()).toEqual(['antigravity', 'claude-code', 'claude-sdk', 'codex', 'grok', 'pi'])
    const bad: string[] = []
    for (const from of [...programs, 'shared']) {
      for (const f of readdirSync(join(ROOT, 'src/harness', from)).map(n => `src/harness/${from}/${n}`)) {
        for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
          const to = resolveFrom(f, spec)?.split('/')
          if (to?.[1] === 'harness' && to[2] !== from && programs.includes(to[2]!)) bad.push(`${f} -> ${to.join('/')}`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  // Two files that load each other compile, and then fail when the program starts ("Cannot access X before initialization"),
  // depending on which one is loaded first. So each door is loaded first once, in a process of its own.
  test('every door and app.ts loads by itself', async () => {
    const files = Object.entries(MODULES).flatMap(([name, m]) => ['index.ts', 'app.ts', ...(m.doors ?? [])].map(f => `src/${name}/${f}`)).filter(f => existsSync(join(ROOT, f)))
    const failed: string[] = []
    const next = async (): Promise<void> => {
      for (let f = files.shift(); f; f = files.shift()) {
        const p = Bun.spawn([process.execPath, '-e', `await import(${JSON.stringify(join(ROOT, f))}); process.exit(0)`], { cwd: ROOT, stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
        const err = await new Response(p.stderr).text()
        if (await p.exited) failed.push(`${f}: ${/^.*Error.*$/m.exec(err)?.[0] ?? err.slice(-200)}`)
      }
    }
    await Promise.all([next(), next(), next(), next()])
    expect(failed).toEqual([])
  }, 60_000)

  // Such a file makes every file that imports it wait as well, and among files that import each other the bundler then builds a
  // binary that does not start ("Cannot use 'await' as an identifier"), while everything run from source works.
  test('no file awaits while it loads', () => {
    const waits: string[] = []
    const walk = (dir: string): void => {
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const p = `${dir}/${e.name}`
        if (e.isDirectory()) walk(p)
        else if (/\.tsx?$/.test(e.name)) {
          const text = readFileSync(join(ROOT, p), 'utf8')
          if (!/\bawait\b/.test(text)) continue
          const find = (n: ts.Node): boolean => {
            if (ts.isFunctionLike(n)) return false
            if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier)) return true
            return ts.forEachChild(n, c => find(c) || undefined) ?? false
          }
          if (find(ts.createSourceFile(p, text, ts.ScriptTarget.Latest, false))) waits.push(p)
        }
      }
    }
    walk('src')
    expect(waits).toEqual([])
  })
})
