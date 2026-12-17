// The app guard: agents never write into applications without the owner's yes.
import { beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decideToolCall, runAppGuard, type GuardEnv } from '../src/lib/bot/app-guard.ts'
import { noticeGuardBlock, guardOwnerNoticesOn, GUARD_NOTICE_COOLDOWN_MS } from '../src/lib/bot/app-guard-notice.ts'
import { guardedCheckArgv } from '../src/lib/jobs/job-sandbox.ts'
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
  test('an agent may remove and prune its worktrees, never with --force; hand-added allows survive', async () => {
    const ctx = agent()
    mkdirSync(join(ctx.botDir, '.claude'), { recursive: true })
    writeFileSync(join(ctx.botDir, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: ['Bash(make test)'] } }))
    await provisionHooks(ctx)
    await provisionHooks(ctx)
    const s = JSON.parse(readFileSync(join(ctx.botDir, '.claude', 'settings.local.json'), 'utf8'))
    expect(s.permissions.allow).toContain('Bash(make test)')
    expect(s.permissions.allow).toContain('Bash(git worktree remove:*)')
    expect(s.permissions.allow).toContain('Bash(git worktree prune)')
    expect(s.permissions.allow.some((a: string) => /force|-f/.test(a))).toBe(false)
    for (const d of ['Bash(git worktree remove --f*)', 'Bash(git worktree remove -f*)', 'Bash(git worktree remove * --f*)', 'Bash(git -C * worktree remove *--f*)']) expect(s.permissions.deny).toContain(d)
    expect(s.permissions.allow).toContain('Bash(git -C * worktree remove *)')
    expect(new Set(s.permissions.allow).size).toBe(s.permissions.allow.length)
  })
  test('settings.local.json gets the deny list and the hook, keeping the agent\'s own', async () => {
    const ctx = agent()
    mkdirSync(join(ctx.botDir, '.claude'), { recursive: true })
    const mine = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }, { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-app-guard-notes' }] }] }, permissions: { deny: ['Read(.env)'], allow: ['Bash(ls)'] } }
    writeFileSync(join(ctx.botDir, '.claude', 'settings.local.json'), JSON.stringify(mine))
    await provisionHooks(ctx)
    await provisionHooks(ctx)
    const s = JSON.parse(readFileSync(join(ctx.botDir, '.claude', 'settings.local.json'), 'utf8'))
    expect(s.permissions.allow).toEqual(['Bash(ls)', 'Bash(git worktree remove:*)', 'Bash(git worktree prune)', 'Bash(git -C * worktree remove *)', 'Bash(git -C * worktree prune)'])
    expect(s.permissions.deny).toContain('Read(.env)')
    for (const d of ['Edit(//Applications/**)', 'Write(~/Applications/**)', 'Write(//System/Applications/**)']) expect(s.permissions.deny).toContain(d)
    expect(s.permissions.deny.some((d: string) => d.includes('.app'))).toBe(false)
    expect(new Set(s.permissions.deny).size).toBe(s.permissions.deny.length)
    const cmds = s.hooks.PreToolUse.flatMap((b: any) => b.hooks.map((h: any) => h.command))
    expect(cmds).toContain('echo mine')
    expect(cmds).toContain('my-app-guard-notes')
    expect(cmds.filter((c: string) => c.includes('internal app-guard')).length).toBe(1)
    expect(s.hooks.PreToolUse.find((b: any) => b.hooks[0].command.includes('internal app-guard')).matcher).toBe('Bash|Glob|Grep|Edit|Write|MultiEdit|NotebookEdit')
    for (const d of ['Read(~/Library/Containers/**)', 'Read(~/Library/Group Containers/**)']) expect(s.permissions.deny).toContain(d)
    expect(cmds.find((c: string) => c.includes('internal app-guard'))).toContain('--bot "helperbot"')
  })
  test('the safety rule is written once, updated in place, and a foreign file is left alone', async () => {
    const ctx = agent()
    const file = join(ctx.botDir, '.claude', 'rules', 'seeyourai-safety.md')
    await provisionSafetyRule(ctx)
    const first = readFileSync(file, 'utf8')
    expect(first).toContain('/Applications')
    expect(first).toContain('proposing a list')
    expect(first).toContain('Never walk the home folder')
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

describe('the read guard', () => {
  const tool = (tool_name: string, tool_input: Record<string, unknown>) => decideToolCall({ tool_name, tool_input, cwd: join(env.home, 'work') }, env)
  test('blocks containers, home walks and mdfind', () => {
    for (const c of [
      'du -sh ~/Library/*', 'find ~ -name node_modules', 'ls "$HOME/Library/Group Containers"', 'mdfind x', 'du -sh ~/Library',
      'cat ~/Library/Containers/com.example.app/Data/x', 'ls -R ~', 'rg foo $HOME', 'grep -r foo /', 'tree ~/Library', 'fd x ~', 'du -sh ~/*',
      'sh -c "ls ${HOME}/Library/Containers"', 'ls ~/Library/Con*', `find ${env.home} -type f`, 'cd ~/Library && du -sh .', 'find . -name x --',
    ]) {
      const r = bash(c, c.startsWith('find . ') ? env.home : undefined)
      expect(r.block, c).toBe(true)
      expect(r.reason, c).toContain('Size named folders')
    }
  })
  test('allows named folders', () => {
    for (const c of ['du -sh ~/Library/Developer/CoreSimulator', 'df -h ~', 'ls ~/Library/LaunchAgents', 'du -sh ~/Library/Caches/helper ~/Library/Developer/Xcode', 'ls', 'find . -name x', 'rg foo src', 'cat notes.md']) {
      expect(bash(c, join(env.home, 'work')).block, c).toBe(false)
    }
  })
  test('a bare cd goes home; walkers only in command position; rg --files; disk tools', () => {
    for (const c of ['cd && du -sh *', 'cd; find . -name x', 'cd -- && du .', 'rg --files ~', 'ncdu ~', 'dust ~/Library', 'gdu /', 'dua ~', 'sudo -u root du -sh ~', 'FOO=1 nice -n 5 find ~ -name x', 'xargs ls -R ~', 'cd ~/work && cd && ls -R']) {
      expect(bash(c, join(env.home, 'work')).block, c).toBe(true)
    }
    for (const c of ['which rg', 'brew install fd', 'echo find ~', 'which du ncdu', 'man grep']) expect(bash(c, env.home).block, c).toBe(false)
  })
  test('a search pattern that looks like a home path is not a walk', () => {
    const cwd = join(env.home, 'work')
    for (const c of ['grep -rn -e /Users/ memory/', 'grep -rn -e /Users/ -e /home/ memory/', 'rg -e /Users/ memory', 'grep -rne /Users/ memory/', 'grep -r /Users/ memory/', 'rg /Users/ memory']) {
      expect(bash(c, cwd).block, c).toBe(false)
    }
    for (const c of ['grep -r x ~', 'grep -rn -e x ~', `grep -r -e x ${env.home}`, 'find ~ -name x', `rg x ${env.home}`, 'rg -e /Users/ ~', 'grep -rn -e foo -e /Users/ ~', `grep -f ${join(env.home, 'Library', 'Containers', 'com.example.app', 'Data', 'x')} memory/`]) {
      expect(bash(c, cwd).block, c).toBe(true)
    }
  })
  test('grep/rg arguments are parsed like the tools do: an option value is not an option, -- ends options', () => {
    const cwd = join(env.home, 'work')
    for (const c of [
      'grep -r -e -e ~', 'grep -re -e ~', 'grep -r --regexp --regexp ~', 'grep -r -- -e ~', 'rg -- -e ~', 'xargs grep -r -e -e ~',
      'grep -r -fe ~', 'grep -r -- -ne ~/Library', 'grep -r --regexp=x ~', 'grep -d recurse x ~', 'grep --directories=recurse x ~',
      'grep --recur x ~', 'grep -rn x memory -e y ~', 'rg -fpats ~', 'grep -r -A 3 x ~', 'egrep -R -e x -- ~', 'fgrep -rf pats ~',
      `grep -f${join(env.home, 'Library', 'Containers', 'com.example.app', 'x')} memory/`, 'rg -r x y ~', 'grep -r x memory ~',
    ]) {
      expect(bash(c, cwd).block, c).toBe(true)
    }
    for (const c of [
      'grep -rn --regexp=/Users/ memory/', 'grep -rn --regexp /Users/ memory/', 'grep -rn -e/Users/ memory/', 'grep -A 3 -rn -e /Users/ memory/',
      'grep -r -- /Users/ memory/', 'grep -er ~ memory/', 'grep -d skip x ~', 'grep -n x ~/notes.md', 'rg --files memory', 'rg -t md /Users/ memory',
    ]) {
      expect(bash(c, cwd).block, c).toBe(false)
    }
  })
  test('Read, Glob and Grep', () => {
    expect(tool('Read', { file_path: '~/Library/Containers/com.example.app/Data/x' }).block).toBe(true)
    expect(tool('Read', { file_path: join(env.home, 'Library', 'Group Containers', 'g.example', 'x') }).block).toBe(true)
    expect(tool('Glob', { pattern: '**/*', path: join(env.home, 'Library') }).block).toBe(true)
    expect(tool('Glob', { pattern: '~/Library/**/*.db' }).block).toBe(true)
    expect(tool('Grep', { pattern: 'x', path: env.home }).block).toBe(true)
    expect(tool('Read', { file_path: join(env.home, 'work', 'notes.md') }).block).toBe(false)
    expect(tool('Glob', { pattern: '**/*.ts' }).block).toBe(false)
    expect(tool('Grep', { pattern: 'x', path: join(env.home, 'Library', 'LaunchAgents') }).block).toBe(false)
  })
  test('a symlink to a container is caught without entering it', () => {
    mkdirSync(join(env.home, 'Library'), { recursive: true })
    mkdirSync(join(env.home, 'Library', 'Containers', 'com.example.app'), { recursive: true })
    symlinkSync(join(env.home, 'Library', 'Containers'), join(env.home, 'work', 'c'))
    expect(bash('cat c/com.example.app/x', join(env.home, 'work')).block).toBe(true)
  })
  test('a block names the agent, the tool and a shortened target', async () => {
    const lines: string[] = []
    const long = 'du -sh ~/Library ' + 'x'.repeat(300)
    const r = await runAppGuard(JSON.stringify({ tool_name: 'Bash', tool_input: { command: long } }), async m => { lines.push(m) }, env, 'helperbot')
    expect(r.code).toBe(2)
    expect(lines[0]).toContain('agent helperbot')
    expect(lines[0]).toContain('Bash (read guard)')
    expect(lines[0]).toContain('du -sh ~/Library')
    expect(lines[0]!.length).toBeLessThan(700)
  })
})

describe('the when: check on macOS', () => {
  test('is wrapped in a profile that denies the container reads; unchanged elsewhere', () => {
    const argv = guardedCheckArgv('test -f x', '/h', { platform: 'darwin', hasSandboxExec: true })
    expect(argv.slice(0, 2)).toEqual(['/usr/bin/sandbox-exec', '-p'])
    expect(argv[2]).toContain('(deny file-read* (subpath "/h/Library/Containers"))')
    expect(argv[2]).toContain('(subpath "/h/Library/Group Containers")')
    expect(argv.slice(3)).toEqual(['/bin/sh', '-c', 'test -f x'])
    expect(guardedCheckArgv('test -f x', '/h', { platform: 'linux' })).toEqual(['/bin/sh', '-c', 'test -f x'])
    expect(guardedCheckArgv('x', '/h', { platform: 'darwin', hasSandboxExec: false })).toEqual(['/bin/sh', '-c', 'x'])
  })
})

describe('lint: only the guard names containers or mdfind', () => {
  test('nothing else in src/ mentions them', () => {
    const hits: string[] = []
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const f = join(d, e.name)
        if (e.isDirectory()) walk(f)
        else if (/\.(ts|tsx)$/.test(e.name) && !f.endsWith(join('lib', 'bot', 'app-guard.ts')) && /Library\/(Group )?Containers|Group Containers|mdfind/.test(readFileSync(f, 'utf8'))) hits.push(f)
      }
    }
    walk(join(import.meta.dir, '..', 'src'))
    expect(hits).toEqual([])
  })
})

describe('the guard notice', () => {
  test('hook asks for it only on read blocks', async () => {
    const seen: string[] = []
    const hook = (cmd: string) => runAppGuard(JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmd } }), async () => {}, env, 'helperbot', async t => { seen.push(t) })
    await hook(`rm -rf ${A()}/Foo.app`)
    expect(seen).toEqual([])
    await hook('du -sh ~/Library')
    expect(seen).toEqual(['du -sh ~/Library'])
  })
  test('goes to the agent, not the owner, by default; throttled per agent per day (injected clock)', async () => {
    let t = 1_000_000
    const agent: string[] = []
    const owner: string[] = []
    const mk = (dir: string, ownerNotices?: boolean) => ({ stateDir: join(root, dir), now: () => t, sendAgent: async (m: string) => { agent.push(m); return true }, sendOwner: async (m: string) => { owner.push(m); return true }, ...(ownerNotices !== undefined ? { ownerNotices } : {}) })
    expect(await noticeGuardBlock('helperbot', 'du -sh ~/Library', mk('a'))).toBe(true)
    expect(agent[0]).toContain('read guard blocked a command of yours: du -sh ~/Library')
    expect(owner).toEqual([])
    t += 60_000
    expect(await noticeGuardBlock('helperbot', 'find ~', mk('a'))).toBe(false)
    expect(await noticeGuardBlock('otherbot', 'find ~', mk('b'))).toBe(true)
    t += GUARD_NOTICE_COOLDOWN_MS
    expect(await noticeGuardBlock('helperbot', 'find ~', mk('a'))).toBe(true)
    expect(agent.length).toBe(3)
    expect(owner).toEqual([])
  })
  test('the owner hears too only when the setting is on', async () => {
    const owner: string[] = []
    const d = { stateDir: join(root, 'c'), now: () => 5_000_000, sendAgent: async () => true, sendOwner: async (m: string) => { owner.push(m); return true }, ownerNotices: true }
    expect(await noticeGuardBlock('helperbot', 'find ~', d)).toBe(true)
    expect(owner).toEqual(["helperbot tried to read another app's folder (or walk the home folder); seeyourai blocked it: find ~"])
    expect(guardOwnerNoticesOn({})).toBe(false)
    expect(guardOwnerNoticesOn({ GUARD_OWNER_NOTICES: '1' })).toBe(true)
    expect(guardOwnerNoticesOn({ GUARD_OWNER_NOTICES: 'off' })).toBe(false)
  })
})

describe('a one-level look at the home folder', () => {
  const bash = (command: string) => decideToolCall({ tool_name: 'Bash', tool_input: { command } }, env)
  test.each(['find ~ -maxdepth 1', 'find ~ -maxdepth 1 -type d', 'find ~ -maxdepth 0', 'find ~ -maxdepth 1 -name ".*"', 'find $HOME -maxdepth 1 -type f', 'ls ~', 'ls -la ~', 'stat ~'])('allows %s', c => {
    expect(bash(c).block).toBe(false)
  })
  test.each(['find ~', 'find ~ -name x', 'find ~ -maxdepth 2', 'find ~ -maxdepth 1 -maxdepth 3', 'find ~ -maxdepth 1 -exec du -s {} +', 'find ~ -maxdepth x', 'find ~/Library', 'find ~/Library -name x', 'ls -R ~', 'ls -laR ~', 'du ~', 'du -sh ~', 'find ~/Library/Containers -maxdepth 1', 'ls ~/Library/Containers'])('blocks %s', c => {
    expect(bash(c).block).toBe(true)
  })
})
