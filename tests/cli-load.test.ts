// What a `seeyourai` command loads before it runs. src/cli.ts is the table of commands: their words, help and
// checks (src/cli/table/, the modules' commands.ts). What a command does is loaded with import() when it runs,
// so `--help`, `--version` and the hooks agents call on every message do not load the whole program first.

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { tmpdir } from 'node:os'
import { COMMANDS, HELP_SECTIONS } from '../src/cli.ts'

const ROOT = join(import.meta.dir, '..')
const scanners = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }

/** Every file of ours that loading `file` loads: static imports only, as Bun runs them (type-only and unused imports drop out). */
function staticGraph(file: string): string[] {
  const seen = new Set<string>()
  const walk = (f: string) => {
    if (seen.has(f)) return
    seen.add(f)
    const imports = scanners[f.endsWith('x') ? 'tsx' : 'ts'].scan(readFileSync(f, 'utf8')).imports
    for (const i of imports) if (i.kind === 'import-statement' && i.path.startsWith('.')) walk(resolve(dirname(f), i.path))
  }
  walk(join(ROOT, file))
  return [...seen].map(f => relative(ROOT, f)).sort()
}

/** The command tables: each names its code's file once (`const code = () => import('…')`) and the function it calls in it. */
const TABLES = [
  ...readdirSync(join(ROOT, 'src/cli/table')).map(f => `src/cli/table/${f}`),
  ...['board', 'browser', 'buzz', 'plan', 'schedules'].map(m => `src/${m}/commands.ts`),
]

describe('what a command loads before it runs', () => {
  const graph = staticGraph('src/cli.ts')

  test('the table is light: --help, --version and every other command start from a few dozen files', () => {
    // 59 when this was written; it was 1006 when every command's code was imported at the top.
    expect(graph.length).toBeLessThan(80)
    // Nothing that reads agents, starts the dashboard or talks to the AI programs.
    for (const heavy of ['src/cli/context.ts', 'src/agents/config.ts', 'src/service/app.ts', 'src/access/app.ts', 'src/board/index.ts', 'src/harness/index.ts', 'src/mail/index.ts']) {
      expect([heavy, graph.includes(heavy)]).toEqual([heavy, false])
    }
  })

  test('every table is found, and each of its files is in the light graph', () => {
    for (const t of TABLES) expect([t, graph.includes(t)]).toEqual([t, true])
  })

  test('the hook an agent runs on every tool call loads almost nothing', () => {
    expect(staticGraph('src/cli/internal.ts').length).toBeLessThan(40)
    expect(staticGraph('src/lib/bot/app-guard.ts').length).toBeLessThan(5)
  })

  // What a command loads when it runs: src/cli.ts, its code, and the files its code imports when it runs (as in src/cli/internal.ts).
  // The limits are what each loaded when they were set, with a little room; in brackets, what it loaded while modules still loaded
  // each other in circles (tests/layers.test.ts).
  test('the commands that run every minute, on every turn and for an agent\'s life load only their part', () => {
    const loads = (...files: string[]) => new Set(files.flatMap(staticGraph)).size
    const runs = {
      // The machine tick, every minute; plan/app.ts for the plan meter, session/control.ts when an agent restarts onto new code.
      tick: loads('src/cli.ts', 'src/cli/tick-cli.ts', 'src/plan/app.ts', 'src/session/control.ts'), // 640 (628)
      // The Stop hook of an agent on a local model, at the end of every turn.
      replyFallback: loads('src/cli.ts', 'src/cli/internal.ts', 'src/chat/reply-fallback.ts'), // 129 (542)
      // `seeyourai mail doctor|setup|log` and `inbox`.
      mail: loads('src/cli.ts', 'src/cli/mail-cli.ts'), // 380 (643)
      // An agent's watchdog, for its whole life.
      watchdog: loads('src/cli.ts', 'src/cli/internal.ts', 'src/agents/index.ts', 'src/agent-settings/index.ts', 'src/host/launch-file.ts', 'src/session/app.ts'), // 478 (606)
    }
    expect(runs.tick).toBeLessThan(720) // 682 with a job that waits for its AI plan (workers/job-limit.ts, plan-limit.ts); 690 with workers/switched-off.ts; 695 with the words of "Keep Tailscale connected" (keep-tailscale/view.ts); 711 with a filling disk (workers/disk-notice.ts) and the API keys a job may go on to (api-keys/); 716 with who is told of trouble (lib/core/told-marker.ts, brain/secret-told.ts, sync-trouble.ts)
    expect(runs.replyFallback).toBeLessThan(140)
    expect(runs.mail).toBeLessThan(415) // 400 with the prompt that stayed in the input box (screen/unsent.ts, unsent-record.ts); 405 with the words of the tailscale command (cli/table/tailscale-cli.ts)
    expect(runs.watchdog).toBeLessThan(525) // 500 with the drop-in for running out of memory (service/oom-policy.ts); 510 with signing in from another computer (ai-setup/account-sign-in.ts); 520 with who is told of trouble and which starts are news (brain/sync-trouble.ts, host/raise.ts, session/boot-online.ts)
  })

  test('each command loads its code, and the function it calls there is there', async () => {
    let calls = 0
    for (const t of TABLES) {
      const text = readFileSync(join(ROOT, t), 'utf8')
      const loaders = new Map([...text.matchAll(/const (\w+) = \(\) => import\('([^']+)'\)/g)].map(m => [m[1]!, m[2]!]))
      expect([t, loaders.size > 0]).toEqual([t, true])
      for (const [, loader, fn] of text.matchAll(/(\w+)\(\)\.then\(m => m\.(\w+)\(args, daemon\)\)/g)) {
        const path = loaders.get(loader!)
        expect([t, loader, path !== undefined]).toEqual([t, loader, true])
        const mod = (await import(resolve(ROOT, dirname(t), path!))) as Record<string, unknown>
        expect([t, fn, typeof mod[fn!]]).toEqual([t, fn, 'function'])
        calls++
      }
    }
    // Every command but `help` and `version` (whose few lines are in the table) runs code from another file.
    expect(calls).toBe(COMMANDS.length - 2)
  }, 60_000)

  test('help prints every listed command\'s lines, in the order of its sections', () => {
    const env = { ...process.env, SEEYOURAI_HOME: mkdtempSync(join(tmpdir(), 'syai-load-')), SEEYOURAI_TEST_SANDBOX: '1' }
    const r = Bun.spawnSync(['bun', 'src/cli.ts', '--help', 'all'], { cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' })
    expect(r.exitCode).toBe(0)
    const out = r.stdout.toString()
    let at = 0
    for (const [, names] of HELP_SECTIONS) {
      for (const n of names) {
        const lines = COMMANDS.find(c => c.name === n)!.help!
        const i = out.indexOf(lines.join('\n'), at)
        expect([n, i >= at]).toEqual([n, true])
        at = i
      }
    }
    const v = Bun.spawnSync(['bun', 'src/cli.ts', '--version'], { cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' })
    expect([v.exitCode, /^seeyourai \S+\n$/.test(v.stdout.toString())]).toEqual([0, true])
  })

  test('the old `maintainer` word starts the dashboard only in the Host\'s own session, looked up when asked', () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-host-'))
    mkdirSync(join(home, 'bots'))
    writeFileSync(join(home, 'bots', 'keeper.env'), 'BOT_ROLE=maintainer\n')
    const asks = (bot: string, args: string[]) => {
      const env = { ...process.env, SEEYOURAI_HOME: home, SEEYOURAI_AGENT_SESSION: bot, BOT_NAME: bot }
      const code = `const { healsDaemon } = await import(${JSON.stringify(join(ROOT, 'src/cli.ts'))}); process.stdout.write(String(healsDaemon('maintainer', ${JSON.stringify(args)})))`
      return Bun.spawnSync([process.execPath, '-e', code], { cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe' }).stdout.toString()
    }
    expect(asks('keeper', ['propose'])).toBe('true')
    expect(asks('keeper', ['status'])).toBe('false')
    expect(asks('other', ['propose'])).toBe('false')
  })
})
