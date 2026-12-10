// The app guard: agents never write into applications without the owner's yes.
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideToolCall, runAppGuard, type GuardEnv } from '../src/lib/bot/app-guard.ts'
import { provisionHooks, provisionSafetyRule } from '../src/commands/bot-folder.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let root: string
let env: GuardEnv
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-guard-')))
  const home = join(root, 'home')
  mkdirSync(join(root, 'Applications', 'Foo.app', 'Contents', 'MacOS'), { recursive: true })
  mkdirSync(join(home, 'Applications', 'Y.app', 'Contents'), { recursive: true })
  mkdirSync(join(home, 'work'), { recursive: true })
  env = { home, roots: [join(root, 'Applications'), join(home, 'Applications')], realpath: realpathSync }
})
const A = () => join(root, 'Applications')
const bash = (command: string, cwd?: string) => decideToolCall({ tool_name: 'Bash', tool_input: { command }, cwd }, env)

describe('blocks', () => {
  test('rm -rf an app, mv, xattr, chmod, tee, redirect', () => {
    for (const c of [
      `rm -rf ${A()}/Foo.app`,
      `mv ${A()}/Foo.app /tmp/x`,
      `xattr -d com.apple.quarantine ${A()}/Z.app`,
      `chmod -R 755 ${A()}`,
      `echo hi | tee ${A()}/a.txt`,
      `echo hi > ${A()}/a.txt`,
      `cd ${A()} && rm -rf Foo.app`,
      `find ${A()} -name '*.tmp' -delete`,
      `ls; sudo rm -rf '${A()}/Foo.app'`,
      `cp /tmp/x ${A()}/Foo.app/Contents/x`,
      `rm -rf ~/Applications/Y.app`,
      `sudo -u root rm -rf ${A()}/Foo.app`,
      `nice -n 5 rm -rf ${A()}/Foo.app`,
      `env -i X=1 rm -rf ${A()}/Foo.app`,
      `time nohup /bin/rm -rf ${A()}/Foo.app`,
      `sh -c 'rm -rf ${A()}/Foo.app'`,
      `bash -lc "echo hi; sudo xattr -cr ${A()}/Foo.app"`,
      `sh -c "bash -c 'rm -rf ${A()}/Foo.app'"`,
    ]) expect(bash(c).block, c).toBe(true)
  })
  test('Edit/Write to a bundle, and a message that tells the agent to ask', () => {
    const r = decideToolCall({ tool_name: 'Write', tool_input: { file_path: join(env.home, 'Applications', 'Y.app', 'Contents', 'Info.plist') } }, env)
    expect(r.block).toBe(true)
    expect(r.reason).toContain('Ask the owner')
  })
  test('a symlink into a bundle', () => {
    const link = join(env.home, 'work', 'shortcut')
    symlinkSync(join(A(), 'Foo.app', 'Contents'), link)
    expect(bash(`rm ${link}/MacOS/foo`).block).toBe(true)
    expect(decideToolCall({ tool_name: 'Write', tool_input: { file_path: join(link, 'new.txt') } }, env).block).toBe(true)
  })
})

describe('allows', () => {
  test('reading, listing, finding, running a binary inside a bundle', () => {
    for (const c of [
      `ls -la ${A()}`,
      `find ${A()} -maxdepth 2 -name '*.app'`,
      `du -sh ${A()}/Foo.app`,
      `${A()}/Foo.app/Contents/MacOS/foo --version`,
      `cat ${A()}/Foo.app/Contents/Info.plist | head`,
      `cp ${A()}/Foo.app/Contents/Info.plist ${env.home}/work/`,
      `ls ${A()} > ${env.home}/work/list.txt`,
      `rm -rf ${env.home}/work/old`,
      `echo hi > /tmp/x.txt`,
      `rm -rf ${env.home}/work/MyApp.app`,
      `mkdir -p ${env.home}/work/MyApp.app/Contents && touch ${env.home}/work/MyApp.app/Contents/Info.plist`,
      `sudo -u root ls ${A()}`,
      `sh -c 'ls ${A()}'`,
    ]) expect(bash(c, join(env.home, 'work')).block, c).toBe(false)
  })
  test('writes elsewhere and reads of apps by the edit tools path', () => {
    expect(decideToolCall({ tool_name: 'Write', tool_input: { file_path: join(env.home, 'work', 'a.txt') } }, env).block).toBe(false)
    expect(decideToolCall({ tool_name: 'Write', tool_input: { file_path: join(env.home, 'work', 'MyApp.app', 'Contents', 'Info.plist') } }, env).block).toBe(false)
    expect(decideToolCall({ tool_name: 'Read', tool_input: { file_path: join(A(), 'Foo.app', 'x') } }, env).block).toBe(false)
  })
})

describe('the hook', () => {
  test('exit 2 on a block, logs it; malformed input fails open with a log line', async () => {
    const lines: string[] = []
    const log = async (m: string) => { lines.push(m) }
    const blocked = await runAppGuard(JSON.stringify({ tool_name: 'Bash', tool_input: { command: `rm -rf ${A()}/Foo.app` } }), log, env)
    expect(blocked.code).toBe(2)
    expect(blocked.stderr).toContain('Ask the owner')
    expect(lines[0]).toContain('blocked')
    const open = await runAppGuard('not json', log, env)
    expect(open.code).toBe(0)
    expect(lines[1]).toContain('allowing it')
    expect((await runAppGuard('{"tool_name":"Bash"}', log, env)).code).toBe(0)
  })
})

describe('provisioning', () => {
  const agent = (over = {}) => {
    const botDir = join(root, 'bot')
    mkdirSync(botDir, { recursive: true })
    return makeTestCtx('helperbot', { botDir, harnessDir: botDir, ...over })
  }
  test('settings.local.json gets the deny list and the hook, keeping the agent\'s own', async () => {
    const ctx = agent()
    mkdirSync(join(ctx.botDir, '.claude'), { recursive: true })
    const mine = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }, { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-app-guard-notes' }] }] }, permissions: { deny: ['Read(.env)'], allow: ['Bash(ls)'] } }
    writeFileSync(join(ctx.botDir, '.claude', 'settings.local.json'), JSON.stringify(mine))
    await provisionHooks(ctx)
    await provisionHooks(ctx)
    const s = JSON.parse(readFileSync(join(ctx.botDir, '.claude', 'settings.local.json'), 'utf8'))
    expect(s.permissions.allow).toEqual(['Bash(ls)'])
    expect(s.permissions.deny).toContain('Read(.env)')
    for (const d of ['Edit(//Applications/**)', 'Write(~/Applications/**)', 'Write(//System/Applications/**)']) expect(s.permissions.deny).toContain(d)
    expect(s.permissions.deny.some((d: string) => d.includes('.app'))).toBe(false)
    expect(new Set(s.permissions.deny).size).toBe(s.permissions.deny.length)
    const cmds = s.hooks.PreToolUse.flatMap((b: any) => b.hooks.map((h: any) => h.command))
    expect(cmds).toContain('echo mine')
    expect(cmds).toContain('my-app-guard-notes')
    expect(cmds.filter((c: string) => c.includes('internal app-guard')).length).toBe(1)
    expect(s.hooks.PreToolUse.find((b: any) => b.hooks[0].command.includes('internal app-guard')).matcher).toBe('Bash|Edit|Write|MultiEdit|NotebookEdit')
  })
  test('the safety rule is written once, updated in place, and a foreign file is left alone', async () => {
    const ctx = agent()
    const file = join(ctx.botDir, '.claude', 'rules', 'seeyourai-safety.md')
    await provisionSafetyRule(ctx)
    const first = readFileSync(file, 'utf8')
    expect(first).toContain('/Applications')
    expect(first).toContain('proposing a list')
    await provisionSafetyRule(ctx)
    expect(readFileSync(file, 'utf8')).toBe(first)
    writeFileSync(file, '<!-- Managed by seeyourai -->\nold text\n')
    await provisionSafetyRule(ctx)
    expect(readFileSync(file, 'utf8')).toBe(first)
    writeFileSync(file, 'the owner wrote this\n')
    await provisionSafetyRule(ctx)
    expect(readFileSync(file, 'utf8')).toBe('the owner wrote this\n')
  })
})
