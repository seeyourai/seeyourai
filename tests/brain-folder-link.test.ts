// The folder link (link/folder-link.ts, link/claude-adapter.ts, commands/brain-brief.ts): `seeyourai brain link <agent>
// [--dir <folder>]`, `unlink --dir`, `brief`, `mail-notice`. A folder comes back byte for byte after link and unlink.
// All names are invented (helperbot, otherbot).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { runBrainLinkCli } from '../src/commands/brain-link-cli.ts'
import { boardOf } from '../src/board/index.ts'
import { setBoardsRoot } from '../src/board/spaces.ts'
import { mailAt } from '../src/mail/index.ts'
import { memoryInboxDir } from '../src/agent-settings/inbox-settings.ts'
import { readFolderLinks } from '../src/link/folder-link.ts'
import { readLinks } from '../src/link/brain-link.ts'
import { BRAIN_WIRE_VERSION, brainSocketHandler } from '../src/brain-api/index.ts'
import { mkdtempSync } from './tmp'

let root = ''
let home = ''
let agentDir = ''
let otherDir = ''
let project = ''
let userHome = ''
let env: Record<string, string | undefined> = {}
let out = ''
const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)
const HELPER_ID = `agent_${'1'.repeat(32)}`
const OTHER_ID = `agent_${'2'.repeat(32)}`
const yes = async () => null

async function run(args: string[], o: { cwd?: string; env?: Record<string, string | undefined>; atTerminal?: boolean } = {}): Promise<number> {
  out = ''
  return runBrainLinkCli(args, { home, env: o.env ?? env, cwd: o.cwd ?? project, write: s => { out += s }, now: () => NOW, userHome, atTerminal: o.atTerminal ?? true, ownerCheck: yes })
}

/** Every file under a folder (and the folder's own empty subfolders), as path -> text: the folder's whole state. */
function snapshot(dir: string): Record<string, string> {
  const s: Record<string, string> = {}
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name)
      const rel = relative(dir, p)
      if (rel.startsWith(join('.git', 'objects')) || rel.startsWith(join('.git', 'hooks')) || rel.startsWith(join('.git', 'refs')) || rel === join('.git', 'HEAD') || rel === join('.git', 'config') || rel === join('.git', 'description')) continue
      if (statSync(p).isDirectory()) { s[`${rel}/`] = ''; walk(p) } else s[rel] = readFileSync(p, 'utf8')
    }
  }
  walk(dir)
  return s
}

const note = (name: string, text: string) => writeFileSync(join(agentDir, 'memory', name), text)
const fm = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\n`

beforeEach(() => {
  setBoardsRoot(null)
  root = realpathSync(mkdtempSync(join(tmpdir(), 'folderlink-')))
  home = join(root, 'home')
  agentDir = join(root, 'brain', 'agents', 'helperbot')
  otherDir = join(root, 'brain', 'agents', 'otherbot')
  project = join(root, 'work', 'demo-project')
  userHome = join(root, 'user')
  for (const d of [join(home, 'bots'), join(root, 'brain', '.git'), join(agentDir, 'memory'), join(agentDir, 'schedules'), otherDir, project, userHome]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${agentDir}\nBOT_CMD=claude\nBOT_ID=${HELPER_ID}\nBOT_DISPLAY_NAME=Helper Bot\n`)
  writeFileSync(join(home, 'bots', 'otherbot.env'), `BOT_DIR=${otherDir}\nBOT_CMD=claude\nBOT_ID=${OTHER_ID}\n`)
  writeFileSync(join(home, 'bots', 'lockedbot.env'), `BOT_DIR=${join(root, 'brain', 'agents', 'lockedbot')}\nBOT_CMD=claude\nPROVISIONED_PROFILE=family\n`)
  env = { SEEYOURAI_BRAIN_ROOT: join(root, 'brain') }
  writeFileSync(join(agentDir, 'AGENTS.md'), '# helperbot\nthe deploy rules\n\n## Taught\n- Say it short.\n')
  writeFileSync(join(agentDir, 'SOUL.md'), 'I am a helper.\n')
  writeFileSync(join(otherDir, 'AGENTS.md'), '# otherbot\n')
  note('MEMORY.md', '- [deploy](deploy-steps.md)\n')
  note('deploy-steps.md', `${fm('deploy-steps', 'How a deploy is done on demo-host')}\nRun it.\n`)
  spawnSync('git', ['init', '-q'], { cwd: project })
})
afterEach(() => { setBoardsRoot(null); rmSync(root, { recursive: true, force: true }) })

const OWNER_SETTINGS = '{\n    "permissions": { "allow": ["Bash(ls)"] },\n  "hooks": { "SessionStart": [ { "hooks": [ { "type": "command", "command": "echo mine" } ] } ] },\n "autoDreamEnabled":true\n}'

describe('link and unlink put the folder back exactly', () => {
  test('a bare folder', async () => {
    const before = snapshot(project)
    expect(await run(['link', 'helperbot'])).toBe(0)
    expect(existsSync(join(project, 'CLAUDE.local.md'))).toBe(true)
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(snapshot(project)).toEqual(before)
    expect(await readFolderLinks(home)).toEqual([])
  })

  for (const [label, md] of [['a CLAUDE.local.md with a trailing newline', 'my own notes\n'], ['one without a trailing newline', 'my own notes'], ['an empty one', ''], ['one ending in a blank line', 'a\n\n']] as const) {
    test(`with ${label} and the owner's settings`, async () => {
      writeFileSync(join(project, 'CLAUDE.local.md'), md)
      mkdirSync(join(project, '.claude'))
      writeFileSync(join(project, '.claude', 'settings.local.json'), OWNER_SETTINGS)
      const before = snapshot(project)
      expect(await run(['link', 'helperbot', '--dir', project])).toBe(0)
      const mid = readFileSync(join(project, 'CLAUDE.local.md'), 'utf8')
      expect(mid.startsWith(md)).toBe(true)
      expect(mid).toContain('<!-- seeyourai brain link: helperbot -->')
      const settings = JSON.parse(readFileSync(join(project, '.claude', 'settings.local.json'), 'utf8'))
      expect(settings.permissions).toEqual({ allow: ['Bash(ls)'] })
      expect(settings.hooks.SessionStart[0].hooks[0].command).toBe('echo mine')
      expect(await run(['unlink', '--dir', project])).toBe(0)
      expect(snapshot(project)).toEqual(before)
    })
  }

  test('after the owner edited both files since, only our parts go', async () => {
    writeFileSync(join(project, 'CLAUDE.local.md'), 'mine\n')
    expect(await run(['link', 'helperbot'])).toBe(0)
    const md = join(project, 'CLAUDE.local.md')
    writeFileSync(md, `top\n${readFileSync(md, 'utf8')}bottom\n`)
    const sp = join(project, '.claude', 'settings.local.json')
    const s = JSON.parse(readFileSync(sp, 'utf8'))
    s.model = 'sonnet'
    s.hooks.SessionStart.push({ hooks: [{ type: 'command', command: 'echo added later' }] })
    writeFileSync(sp, JSON.stringify(s))
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(readFileSync(md, 'utf8')).toBe('top\nmine\nbottom\n')
    expect(JSON.parse(readFileSync(sp, 'utf8'))).toEqual({ model: 'sonnet', hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo added later' }] }] } })
  })

  test('a setting the owner had comes back as they had it', async () => {
    mkdirSync(join(project, '.claude'))
    writeFileSync(join(project, '.claude', 'settings.local.json'), '{"autoMemoryDirectory":"/somewhere/mine","autoDreamEnabled":true}\n')
    expect(await run(['link', 'helperbot'])).toBe(0)
    const sp = join(project, '.claude', 'settings.local.json')
    const s = JSON.parse(readFileSync(sp, 'utf8'))
    s.extra = 1
    writeFileSync(sp, JSON.stringify(s)) // edited, so the byte copy no longer applies
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(JSON.parse(readFileSync(sp, 'utf8'))).toEqual({ autoMemoryDirectory: '/somewhere/mine', autoDreamEnabled: true, extra: 1 })
  })

  test('a folder inside a git repo is kept out of git, and the exclude file is put back', async () => {
    const exclude = join(project, '.git', 'info', 'exclude')
    const before = readFileSync(exclude, 'utf8')
    expect(await run(['link', 'helperbot'])).toBe(0)
    const mid = readFileSync(exclude, 'utf8')
    // Each file is in the exclude list, unless git already ignored it (a global ignore file on this computer can).
    for (const f of ['CLAUDE.local.md', '.claude/settings.local.json']) {
      const ignoredElsewhere = mid.includes(`/${f}`) || spawnSync('git', ['check-ignore', '-q', '--no-index', '--', f], { cwd: project, env: { ...process.env, GIT_DIR: join(project, '.git'), GIT_WORK_TREE: project }, stdio: 'ignore' }).status === 0
      expect(ignoredElsewhere).toBe(true)
    }
    expect(spawnSync('git', ['status', '--porcelain'], { cwd: project, encoding: 'utf8' }).stdout).toBe('')
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(readFileSync(exclude, 'utf8')).toBe(before)
  })

  test('a file already ignored is not added to the exclude list', async () => {
    writeFileSync(join(project, '.gitignore'), 'CLAUDE.local.md\n.claude/settings.local.json\n')
    const before = readFileSync(join(project, '.git', 'info', 'exclude'), 'utf8')
    expect(await run(['link', 'helperbot'])).toBe(0)
    expect(readFileSync(join(project, '.git', 'info', 'exclude'), 'utf8')).toBe(before)
  })
})

describe('what link writes', () => {
  test('the block imports the soul and the instructions by full path; the hooks and the memory inbox are set', async () => {
    expect(await run(['link', 'helperbot'])).toBe(0)
    const md = readFileSync(join(project, 'CLAUDE.local.md'), 'utf8')
    expect(md).toContain(`@${join(agentDir, 'SOUL.md')}\n`)
    expect(md).toContain(`@${join(agentDir, 'AGENTS.md')}\n`)
    expect(md.trimEnd().endsWith('<!-- end seeyourai brain link -->')).toBe(true)
    const s = JSON.parse(readFileSync(join(project, '.claude', 'settings.local.json'), 'utf8'))
    expect(s.hooks.SessionStart[0].hooks[0].command).toBe('seeyourai brain brief --agent helperbot')
    expect(s.hooks.UserPromptSubmit[0].hooks[0].command).toBe('seeyourai brain mail-notice --agent helperbot')
    expect(s.autoMemoryDirectory).toBe(memoryInboxDir(home, 'helperbot'))
    expect(s.autoDreamEnabled).toBe(false)
    expect(out).toContain('is linked to helperbot')
    expect(readdirSync(project).sort()).toEqual(['.claude', '.git', 'CLAUDE.local.md'])
  })

  test('an instructions file that already pulls the soul in is not read twice', async () => {
    writeFileSync(join(agentDir, 'CLAUDE.md'), '@SOUL.md\nrules\n')
    rmSync(join(agentDir, 'AGENTS.md'))
    expect(await run(['link', 'helperbot'])).toBe(0)
    const md = readFileSync(join(project, 'CLAUDE.local.md'), 'utf8')
    expect(md).not.toContain(`@${join(agentDir, 'SOUL.md')}`)
    expect(md).toContain(`@${join(agentDir, 'CLAUDE.md')}`)
  })

  test('the default folder is the current one, and a settings file that is not JSON stops it with nothing written', async () => {
    mkdirSync(join(project, '.claude'))
    writeFileSync(join(project, '.claude', 'settings.local.json'), '{ not json')
    const before = snapshot(project)
    expect(await run(['link', 'helperbot'])).toBe(1)
    expect(out).toContain('not valid JSON')
    expect(snapshot(project)).toEqual(before)
    expect(await readFolderLinks(home)).toEqual([])
  })

  test('the skill link and the folder link live in one records file, each kept when the other is saved', async () => {
    expect(await run(['link', 'helperbot', '--to', 'claude'])).toBe(0)
    expect(await run(['link', 'helperbot'])).toBe(0)
    expect((await readLinks(home)).length).toBe(1)
    expect((await readFolderLinks(home)).length).toBe(1)
    expect(await run(['unlink', 'helperbot', '--to', 'claude'])).toBe(0)
    expect((await readFolderLinks(home)).length).toBe(1)
    expect(await run(['links'])).toBe(0)
    expect(out).toContain('folder')
  })

  test('linking again to another agent switches cleanly', async () => {
    writeFileSync(join(project, 'CLAUDE.local.md'), 'mine\n')
    const before = snapshot(project)
    expect(await run(['link', 'helperbot'])).toBe(0)
    expect(await run(['link', 'otherbot'])).toBe(0)
    expect(out).toContain('switched')
    const md = readFileSync(join(project, 'CLAUDE.local.md'), 'utf8')
    expect(md).toContain('brain link: otherbot')
    expect(md).not.toContain('helperbot')
    expect(md.match(/seeyourai brain link:/g)?.length).toBe(1)
    const s = JSON.parse(readFileSync(join(project, '.claude', 'settings.local.json'), 'utf8'))
    expect(s.hooks.SessionStart).toHaveLength(1)
    expect(s.hooks.SessionStart[0].hooks[0].command).toContain('otherbot')
    expect(s.autoMemoryDirectory).toBe(memoryInboxDir(home, 'otherbot'))
    expect((await readFolderLinks(home)).map(l => l.agent)).toEqual(['otherbot'])
    expect(await run(['unlink', 'helperbot', '--dir', project])).toBe(1) // linked to otherbot, not helperbot
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(snapshot(project)).toEqual(before)
  })
})

describe('who may, and where', () => {
  test('refused for a job, a clone, an agent session, and away from a terminal; nothing written', async () => {
    const before = snapshot(project)
    for (const [e, tty] of [[{ ...env, SEEYOURAI_JOB: 'j-1' }, true], [{ ...env, SEEYOURAI_INSTANCE: 'i-1' }, true], [{ ...env, BOT_NAME: 'otherbot' }, true], [{ ...env, CLAUDECODE: '1' }, true], [env, false]] as const) {
      expect(await run(['link', 'helperbot'], { env: e, atTerminal: tty })).toBe(1)
      expect(out).toContain('refused')
    }
    expect(snapshot(project)).toEqual(before)
    expect(await run(['link', 'helperbot'])).toBe(0)
    expect(await run(['unlink', '--dir', project], { env: { ...env, SEEYOURAI_JOB: 'j-1' } })).toBe(1)
    expect(existsSync(join(project, 'CLAUDE.local.md'))).toBe(true)
  })

  test('refused: a locked-down agent, a missing agent, no ID, a missing folder, a file, the home folder, seeyourai\'s own folders, a folder above an agent', async () => {
    expect(await run(['link', 'lockedbot'])).toBe(1)
    expect(await run(['link', 'nobody'])).toBe(1)
    expect(await run(['link'])).toBe(1)
    expect(out).toContain('which agent')
    expect(await run(['link', 'helperbot', '--dir', join(root, 'nope')])).toBe(1)
    writeFileSync(join(root, 'afile'), 'x')
    expect(await run(['link', 'helperbot', '--dir', join(root, 'afile')])).toBe(1)
    expect(await run(['link', 'helperbot', '--dir', userHome])).toBe(1)
    expect(out).toContain('home folder')
    expect(await run(['link', 'helperbot', '--dir', agentDir])).toBe(1)
    expect(out).toContain('own folders')
    expect(await run(['link', 'helperbot', '--dir', join(root, 'brain')])).toBe(1)
    expect(await run(['link', 'helperbot', '--dir', root])).toBe(1)
    expect(out).toContain('holds an agent')
    writeFileSync(join(home, 'bots', 'noid.env'), `BOT_DIR=${join(root, 'brain', 'agents', 'noid')}\nBOT_CMD=claude\n`)
    expect(await run(['link', 'noid'])).toBe(1)
    expect(out).toContain('no lasting ID')
    expect(await readFolderLinks(home)).toEqual([])
  })

  test('a folder reached through a symlink is linked where it really is', async () => {
    const via = join(root, 'via')
    symlinkSync(project, via)
    expect(await run(['link', 'helperbot', '--dir', via])).toBe(0)
    expect((await readFolderLinks(home))[0]!.dir).toBe(project)
    expect(await run(['unlink', '--dir', project])).toBe(0)
  })

  test('unlink of a folder that is not linked says so', async () => {
    expect(await run(['unlink', '--dir', project])).toBe(1)
    expect(out).toContain('not linked')
  })

  test('a settings or CLAUDE.local.md that is a link is refused', async () => {
    writeFileSync(join(root, 'elsewhere.md'), 'x')
    symlinkSync(join(root, 'elsewhere.md'), join(project, 'CLAUDE.local.md'))
    expect(await run(['link', 'helperbot'])).toBe(1)
    expect(readFileSync(join(root, 'elsewhere.md'), 'utf8')).toBe('x')
  })
})

describe('a linked .claude or .codex folder is never written through', () => {
  const theirs = () => {
    const d = join(root, 'theirs')
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'settings.local.json'), '{}\n')
    return d
  }

  test('claude: link refuses a linked .claude and leaves both folders as they were', async () => {
    const t = theirs()
    symlinkSync(t, join(project, '.claude'))
    const before = snapshot(t)
    expect(await run(['link', 'helperbot'])).toBe(1)
    expect(out).toContain(`${join(project, '.claude')} is a link`)
    expect(snapshot(t)).toEqual(before)
    expect(existsSync(join(project, 'CLAUDE.local.md'))).toBe(false)
    expect(await readFolderLinks(home)).toEqual([])
  })

  for (const [tool, folder] of [['claude', '.claude'], ['codex', '.codex']] as const) {
    test(`${tool}: unlink writes nothing through a ${folder} that became a link after link`, async () => {
      expect(await run(['link', 'helperbot', '--tool', tool])).toBe(0)
      const moved = join(root, 'moved')
      renameSync(join(project, folder), moved)
      symlinkSync(moved, join(project, folder))
      const before = snapshot(moved)
      await run(['unlink', '--dir', project])
      expect(snapshot(moved)).toEqual(before)
      expect(out).toContain(`${join(project, folder)} is a link`)
    })
  }

  for (const [tool, folder] of [['claude', '.claude'], ['codex', '.codex']] as const) {
    test(`${tool}: with ${folder} a link, a refused unlink changes nothing, and it turns off once our part is taken out by hand`, async () => {
      expect(await run(['link', 'helperbot', '--tool', tool])).toBe(0)
      const moved = join(root, 'moved')
      renameSync(join(project, folder), moved)
      symlinkSync(moved, join(project, folder))
      const before = snapshot(project)
      expect(await run(['unlink', '--dir', project])).toBe(1)
      expect(snapshot(project)).toEqual(before)
      for (const name of readdirSync(moved)) writeFileSync(join(moved, name), name.endsWith('.json') ? '{}\n' : '')
      const byHand = snapshot(moved)
      expect(await run(['unlink', '--dir', project])).toBe(0)
      expect(snapshot(moved)).toEqual(byHand)
      expect(await readFolderLinks(home)).toEqual([])
      expect(existsSync(join(project, 'CLAUDE.local.md'))).toBe(false)
    })
  }

  test('claude: with .claude a link, unlink still refuses while Claude Code\'s memory points at the inbox', async () => {
    expect(await run(['link', 'helperbot'])).toBe(0)
    const moved = join(root, 'moved')
    renameSync(join(project, '.claude'), moved)
    symlinkSync(moved, join(project, '.claude'))
    const file = join(moved, 'settings.local.json')
    const { hooks: _hooks, ...left } = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify(left))
    expect(await run(['unlink', '--dir', project])).toBe(1)
    expect(out).toContain('the seeyourai hooks and autoMemoryDirectory')
    const { autoMemoryDirectory: _inbox, ...rest } = left
    expect(rest.autoDreamEnabled).toBe(false)
    writeFileSync(file, JSON.stringify(rest))
    expect(await run(['unlink', '--dir', project])).toBe(0)
  })

  test('a skill link to a .codex/skills under a linked .codex is refused', async () => {
    const t = theirs()
    mkdirSync(join(t, 'skills'))
    symlinkSync(t, join(project, '.codex'))
    const before = snapshot(t)
    expect(await run(['link', 'helperbot', '--to', join(project, '.codex', 'skills')])).toBe(1)
    expect(out).toContain('is a link')
    expect(snapshot(t)).toEqual(before)
  })
})

describe('a linked folder may read the brain, not only get its brief', () => {
  const overSocket = async (agent: string): Promise<any> => (await brainSocketHandler(home)(new Request('http://localhost/brain', {
    method: 'POST', headers: { host: 'localhost' }, body: JSON.stringify({ v: BRAIN_WIRE_VERSION, fn: 'find', args: { kind: 'note', agent } }),
  }))).json()

  for (const tool of ['claude', 'codex']) {
    test(`linked with --tool ${tool}: search, read and find work; after unlink they are refused again`, async () => {
      note('home-plans.md', `${fm('home-plans', 'plans').replace('metadata:', 'private: true\nmetadata:')}\nnot for a tool\n`)
      expect((await overSocket('helperbot')).error.code).toBe('refused')
      expect(await run(['link', 'helperbot', '--tool', tool, '--dir', project])).toBe(0)
      expect(await run(['read', 'helperbot', 'deploy-steps'])).toBe(0)
      expect(out).toContain('Run it.')
      expect(await run(['search', 'helperbot', 'deploy'])).toBe(0)
      const r = await overSocket('helperbot')
      expect(JSON.stringify(r)).toContain('deploy-steps')
      expect(JSON.stringify(r)).not.toContain('home-plans')
      expect(await run(['read', 'helperbot', 'home-plans'])).not.toBe(0)
      // Only that agent, and never for a job or a clone.
      expect((await overSocket('otherbot')).error.code).toBe('refused')
      expect(await run(['read', 'helperbot', 'deploy-steps'], { env: { ...env, SEEYOURAI_JOB: '1' } })).not.toBe(0)
      expect(await run(['unlink', '--dir', project])).toBe(0)
      expect((await overSocket('helperbot')).error.code).toBe('refused')
    })
  }

  test('the link is the agent\'s, not the folder\'s: a command run elsewhere may read and suggest too; a clone and a locked-down agent may not', async () => {
    expect(await run(['link', 'helperbot'])).toBe(0)
    expect(out).toContain('any program running as you, not only in this folder')
    expect(await run(['read', 'helperbot', 'deploy-steps'], { cwd: userHome })).toBe(0)
    expect(await run(['suggest', 'helperbot', '--title', 'new-note', '--text', 'a note', '--why', 'a test'], { cwd: userHome })).toBe(0)
    expect(existsSync(join(agentDir, 'memory', 'new-note.md'))).toBe(false)
    for (const who of [{ SEEYOURAI_INSTANCE: 'i-1' }, { BOT_RESTRICTED: '1' }, { BOT_NAME: 'lockedbot' }]) {
      expect(await run(['read', 'helperbot', 'deploy-steps'], { env: { ...env, ...who } })).toBe(1)
      expect(await run(['suggest', 'helperbot', '--title', 'other-note', '--text', 'x', '--why', 'y'], { env: { ...env, ...who } })).toBe(1)
    }
  })

  describe('every way to turn it off turns it off', () => {
    const refusedNow = async () => { expect(await run(['read', 'helperbot', 'deploy-steps'])).toBe(1); expect(out).toContain('not linked') }

    test('unlink --all takes folder links too, and puts the folder back', async () => {
      const before = snapshot(project)
      await run(['link', 'helperbot'])
      expect(await run(['unlink', '--all'])).toBe(0)
      expect(out).toContain('no brain is linked now (1 link turned off)')
      expect(snapshot(project)).toEqual(before)
      await refusedNow()
    })

    test('unlink <agent> takes both kinds, and no other agent\'s', async () => {
      const second = join(root, 'work', 'second')
      mkdirSync(second)
      await run(['link', 'helperbot'])
      await run(['link', 'otherbot', '--dir', second])
      expect(await run(['link', 'helperbot', '--to', 'claude'])).toBe(0)
      expect(await run(['unlink', 'helperbot'])).toBe(0)
      expect(out).toContain('no longer linked: search, read and suggest are refused')
      expect((await readFolderLinks(home)).map(l => l.agent)).toEqual(['otherbot'])
      expect(await readLinks(home)).toEqual([])
      await refusedNow()
    })

    test('unlink <agent> --to only takes the skill, and says the brain is still linked', async () => {
      await run(['link', 'helperbot'])
      await run(['link', 'helperbot', '--to', 'claude'])
      expect(await run(['unlink', 'helperbot', '--to', 'claude'])).toBe(0)
      expect(out).toContain('still linked elsewhere')
      expect(await run(['read', 'helperbot', 'deploy-steps'])).toBe(0)
    })

    test('a folder that was moved or deleted: --dir with its old path, or --all', async () => {
      for (const args of [['unlink', '--dir', project], ['unlink', '--all']]) {
        await run(['link', 'helperbot'])
        const moved = join(root, 'work', `moved-${args.length}`)
        renameSync(project, moved)
        expect(await run(args, { cwd: userHome })).toBe(0)
        expect(out).toContain('not there any more')
        expect(out).toContain('take out what link wrote yourself')
        expect(out).toContain('CLAUDE.local.md')
        expect(await readFolderLinks(home)).toEqual([])
        mkdirSync(project)
        await refusedNow()
      }
    })

    test('moved, with a link left in its place: the files behind it are put back', async () => {
      const before = snapshot(project)
      await run(['link', 'helperbot'])
      const moved = join(root, 'work', 'moved')
      renameSync(project, moved)
      symlinkSync(moved, project)
      expect(await run(['unlink', 'helperbot'])).toBe(0)
      expect(out).not.toContain('not there any more')
      expect(snapshot(moved)).toEqual(before)
    })

    test('the block with other line endings is taken out; one without its end is STILL LINKED', async () => {
      const f = join(project, 'CLAUDE.local.md')
      await run(['link', 'helperbot'])
      writeFileSync(f, `my own line\r\n${readFileSync(f, 'utf8').replaceAll('\n', '\r\n')}`)
      expect(await run(['unlink', 'helperbot'])).toBe(0)
      expect(readFileSync(f, 'utf8')).toBe('my own line\r\n')
      rmSync(f)
      await run(['link', 'helperbot'])
      writeFileSync(f, readFileSync(f, 'utf8').replace('<!-- end seeyourai brain link -->', ''))
      for (const args of [['unlink', 'helperbot'], ['unlink', '--all']]) {
        expect(await run(args)).toBe(1)
        expect(out).toContain('STILL LINKED')
      }
      expect(await run(['unlink', '--dir', project])).toBe(1)
      expect(out).not.toContain('no longer linked')
    })

    test('files that cannot be put back: it says STILL LINKED and fails, never that it is off', async () => {
      await run(['link', 'helperbot'])
      rmSync(join(project, 'CLAUDE.local.md'))
      mkdirSync(join(project, 'CLAUDE.local.md'))
      for (const args of [['unlink', '--all'], ['unlink', 'helperbot']]) {
        expect(await run(args)).toBe(1)
        expect(out).toContain('STILL LINKED')
        expect(out).not.toContain('no longer linked')
        expect(out).not.toContain('no brain is linked now')
      }
      expect((await readFolderLinks(home)).length).toBe(1)
    })
  })

  test('a later agent of the same name does not inherit the folder link', async () => {
    await run(['link', 'helperbot'])
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${agentDir}\nBOT_CMD=claude\nBOT_ID=agent_${'9'.repeat(32)}\n`)
    expect((await overSocket('helperbot')).error.code).toBe('refused')
  })

  test('linking Claude Code says the one step that is left', async () => {
    await run(['link', 'helperbot'])
    expect(out).toContain('files from outside the folder')
  })
})

describe('brief and mail-notice', () => {
  async function fixture() {
    note('zeta.md', `${fm('zeta', 'The newest note')}\nx\n`)
    for (let i = 0; i < 20; i++) note(`filler-${String(i).padStart(2, '0')}.md`, `${fm(`filler-${i}`, `filler ${i}`)}\nx\n`)
    setBoardsRoot(null)
    const board = boardOf({ dir: agentDir, name: 'helperbot' })
    const t = new Date(NOW)
    for (const title of ['Ship the docs', 'Fix the login', 'Plan the week', 'Tidy the notes', 'Not shown, fifth']) await board.change({ action: 'add', title }, { now: t })
    await board.change({ action: 'move', id: (await board.read()).tasks[0]!.id, status: 'In Progress' }, { now: t })
    writeFileSync(join(agentDir, 'schedules', 'morning.md'), '---\ncron: "0 9 * * *"\n---\nSay good morning.\n')
    setBoardsRoot(null)
  }

  test('the brief: name, 15 newest notes, board, next runs, mail; short and quiet about what is absent', async () => {
    await run(['link', 'helperbot'])
    // bare agent: only the head, the notes it has
    expect(await run(['brief'])).toBe(0)
    expect(out).toContain("Helper Bot's brain (helperbot)")
    expect(out).toContain('deploy-steps')
    expect(out).not.toContain('Doing:')
    expect(out).not.toContain('Unread mail')
    expect(out).not.toContain('Next scheduled runs')
    await fixture()
    await mailAt(home).tellAgent('helperbot', 'The build is green.\nmore lines', { from: 'otherbot', subject: 'Build result' })
    expect(await run(['brief'], { cwd: join(project) })).toBe(0)
    const b = out
    expect(b.length).toBeLessThan(4800)
    expect((b.match(/^- (zeta|filler-|deploy-steps)/gm) ?? []).length).toBe(15)
    expect(b).toContain('Doing:')
    expect(b).toContain('Ship the docs')
    expect(b).toContain('To do next:')
    expect(b).toContain('Fix the login')
    expect(b).toContain('Tidy the notes')
    expect(b).not.toContain('Not shown, fifth')
    expect(b).toContain('Next scheduled runs:')
    expect(b).toContain('morning at 2026-12-22 09:00')
    expect(b).toContain('Unread mail: 1')
    expect(b).toContain('from otherbot: Build result')
    expect(b).not.toContain('The build is green')
    expect(b).not.toContain('SOUL')
  })

  test('the agent comes from --agent, else the folder the session is in (a subfolder too), else BOT_NAME; else which_agent', async () => {
    await run(['link', 'helperbot'])
    const sub = join(project, 'src', 'deep')
    mkdirSync(sub, { recursive: true })
    expect(await run(['brief'], { cwd: sub })).toBe(0)
    expect(out).toContain('helperbot')
    expect(await run(['brief', '--agent', 'helperbot'], { cwd: root })).toBe(0)
    expect(await run(['brief'], { cwd: root })).toBe(1)
    expect(out).toContain('which_agent')
    expect(out).toContain('helperbot')
    expect(out).toContain('otherbot')
    expect(await run(['brief'], { cwd: root, env: { ...env, BOT_NAME: 'otherbot' } })).toBe(0)
    expect(out).toContain('Brief from')
  })

  test('refused for an agent no folder is linked to, for a job, and for a record of another agent of that name', async () => {
    expect(await run(['brief', '--agent', 'helperbot'])).toBe(1)
    expect(out).toContain('not linked')
    await run(['link', 'helperbot'])
    expect(await run(['brief', '--agent', 'helperbot'], { env: { ...env, SEEYOURAI_JOB: 'j-1' } })).toBe(1)
    expect(await run(['mail-notice', '--agent', 'lockedbot'])).toBe(1)
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${agentDir}\nBOT_CMD=claude\nBOT_ID=${OTHER_ID}\n`)
    expect(await run(['brief', '--agent', 'helperbot'])).toBe(1)
    expect(out).toContain('must link it again')
    expect(await run(['mail-notice', '--agent', 'helperbot'])).toBe(1)
  })

  test('mail-notice: silent at first, one line for new mail once, then silent again', async () => {
    await run(['link', 'helperbot'])
    expect(await run(['mail-notice'])).toBe(0)
    expect(out).toBe('')
    await mailAt(home).tellAgent('helperbot', 'hello', { from: 'otherbot', subject: 'Hi' })
    expect(await run(['mail-notice'])).toBe(0)
    expect(out).toBe('1 new message from otherbot; read it with: seeyourai inbox helperbot\n')
    expect(await run(['mail-notice'])).toBe(0)
    expect(out).toBe('')
    await mailAt(home).tellAgent('helperbot', 'a', { from: 'otherbot', subject: 'A' })
    await mailAt(home).tellAgent('helperbot', 'b', { from: 'demo-peer', subject: 'B' })
    expect(await run(['mail-notice'])).toBe(0)
    expect(out).toBe('2 new messages from demo-peer, otherbot; read them with: seeyourai inbox helperbot\n')
    // Mail the brief already listed is not announced again.
    await mailAt(home).tellAgent('helperbot', 'c', { from: 'otherbot', subject: 'C' })
    expect(await run(['brief'])).toBe(0)
    expect(out).toContain('Unread mail: 4')
    expect(await run(['mail-notice'])).toBe(0)
    expect(out).toBe('')
  })

  test('a sender name cannot smuggle control characters into the line', async () => {
    await run(['link', 'helperbot'])
    await run(['mail-notice'])
    await mailAt(home).tellAgent('helperbot', 'x', { from: 'otherbot\u202e\u001b[31m', subject: 's' })
    await run(['mail-notice'])
    expect(out).not.toMatch(/[\u202e\u001b]/)
  })
})

describe('the Codex adapter (--tool codex)', () => {
  const HOOKS = () => join(project, '.codex', 'hooks.json')
  const OWNER_HOOKS = '{\n  "hooks": { "SessionStart": [ { "matcher": "startup", "hooks": [ { "type": "command", "command": "echo mine" } ] } ] },\n "x":1\n}'

  test('a bare folder: only .codex/ and the exclude lines are written, and unlink puts it back', async () => {
    const before = snapshot(project)
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    expect(out).toContain('Codex loads project hooks and tools only for trusted projects: trust this folder in Codex once.')
    expect(out).toContain('when a session starts, resumes or is compacted')
    expect(readdirSync(project).sort()).toEqual(['.codex', '.git'])
    expect(existsSync(join(project, 'AGENTS.md'))).toBe(false)
    expect(existsSync(join(project, 'AGENTS.override.md'))).toBe(false)
    const h = JSON.parse(readFileSync(HOOKS(), 'utf8'))
    expect(h.hooks.SessionStart[0].hooks[0]).toEqual({ type: 'command', command: 'seeyourai brain brief --agent helperbot --soul', timeout: 10, additionalContextLimit: 8000 })
    expect(h.hooks.UserPromptSubmit[0].hooks[0].command).toBe('seeyourai brain mail-notice --agent helperbot')
    expect((await readFolderLinks(home))[0]!.tool).toBe('codex')
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(snapshot(project)).toEqual(before)
    expect(await readFolderLinks(home)).toEqual([])
  })

  test("an existing hooks.json keeps the owner's entries, and comes back byte for byte", async () => {
    mkdirSync(join(project, '.codex'))
    writeFileSync(HOOKS(), OWNER_HOOKS)
    const before = snapshot(project)
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    const h = JSON.parse(readFileSync(HOOKS(), 'utf8'))
    expect(h.x).toBe(1)
    expect(h.hooks.SessionStart[0].hooks[0].command).toBe('echo mine')
    expect(h.hooks.SessionStart).toHaveLength(2)
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(snapshot(project)).toEqual(before)
  })

  test('edited by the owner since link: only our hooks go', async () => {
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    const h = JSON.parse(readFileSync(HOOKS(), 'utf8'))
    h.hooks.SessionStart.push({ hooks: [{ type: 'command', command: 'echo later' }] })
    writeFileSync(HOOKS(), JSON.stringify(h))
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(JSON.parse(readFileSync(HOOKS(), 'utf8'))).toEqual({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo later' }] }] } })
  })

  test('a hooks.json that git tracks is refused and left alone', async () => {
    mkdirSync(join(project, '.codex'))
    writeFileSync(HOOKS(), OWNER_HOOKS)
    spawnSync('git', ['add', '.codex/hooks.json'], { cwd: project })
    const before = snapshot(project)
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(1)
    expect(out).toContain('tracked in git')
    expect(snapshot(project)).toEqual(before)
    expect(await readFolderLinks(home)).toEqual([])
  })

  test('kept out of git, the exclude file put back, and a file git already ignores is not added', async () => {
    const exclude = join(project, '.git', 'info', 'exclude')
    const before = readFileSync(exclude, 'utf8')
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    expect(readFileSync(exclude, 'utf8')).toContain('/.codex/hooks.json')
    expect(spawnSync('git', ['status', '--porcelain'], { cwd: project, encoding: 'utf8' }).stdout).toBe('')
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(readFileSync(exclude, 'utf8')).toBe(before)
    writeFileSync(join(project, '.gitignore'), '.codex/\n')
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    expect(readFileSync(exclude, 'utf8')).toBe(before)
  })

  test('switching between agents and between tools leaves one clean link', async () => {
    writeFileSync(join(project, 'CLAUDE.local.md'), 'mine\n')
    const before = snapshot(project)
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    expect(await run(['link', 'otherbot', '--tool', 'codex'])).toBe(0)
    expect(out).toContain('switched')
    const h = JSON.parse(readFileSync(HOOKS(), 'utf8'))
    expect(h.hooks.SessionStart).toHaveLength(1)
    expect(h.hooks.SessionStart[0].hooks[0].command).toContain('otherbot')
    expect(await run(['link', 'helperbot'])).toBe(0) // back to claude: the codex files go
    expect(existsSync(join(project, '.codex'))).toBe(false)
    expect(readFileSync(join(project, 'CLAUDE.local.md'), 'utf8')).toContain('brain link: helperbot')
    expect(await run(['unlink', '--dir', project])).toBe(0)
    expect(snapshot(project)).toEqual(before)
  })

  test('refusals are the same: a job, a bad json file, an unknown tool, --tool with --to', async () => {
    expect(await run(['link', 'helperbot', '--tool', 'codex'], { env: { ...env, SEEYOURAI_JOB: 'j-1' } })).toBe(1)
    mkdirSync(join(project, '.codex'))
    writeFileSync(HOOKS(), '{ nope')
    const before = snapshot(project)
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(1)
    expect(out).toContain('not valid JSON')
    expect(snapshot(project)).toEqual(before)
    expect(await run(['link', 'helperbot', '--tool', 'nonesuch'])).toBe(1)
    expect(out).toContain('no folder link for nonesuch')
    expect(await run(['link', 'helperbot', '--tool', 'codex', '--to', 'claude'])).toBe(1)
  })

  test('brief --soul: soul, then the rules (no second soul import), then the brief; size capped', async () => {
    writeFileSync(join(agentDir, 'AGENTS.md'), '# helperbot\nthe deploy rules\n\n## Taught\n- Say it short.\n\n@SOUL.md\n')
    await run(['link', 'helperbot', '--tool', 'codex'])
    expect(await run(['brief', '--soul'])).toBe(0)
    const b = out
    expect(b.indexOf('I am a helper.')).toBeGreaterThanOrEqual(0)
    expect(b.indexOf('I am a helper.')).toBeLessThan(b.indexOf('- Say it short.'))
    expect(b.indexOf('- Say it short.')).toBeLessThan(b.indexOf("Brief from Helper Bot's brain"))
    expect(b).not.toContain('@SOUL.md')
    expect(b).toContain('deploy-steps')
    // Without the flag the soul is not repeated (Claude Code imports it).
    expect(await run(['brief'])).toBe(0)
    expect(out).not.toContain('I am a helper.')
    // Huge files: the rules and the soul are cut at their caps, the whole stays under the hook's 8,000 tokens (four characters each).
    writeFileSync(join(agentDir, 'SOUL.md'), 'S'.repeat(50000))
    writeFileSync(join(agentDir, 'AGENTS.md'), `${'R'.repeat(50000)}\n`)
    for (let i = 0; i < 20; i++) note(`filler-${String(i).padStart(2, '0')}.md`, `${fm(`filler-${i}`, 'x'.repeat(80))}\nx\n`)
    expect(await run(['brief', '--soul'])).toBe(0)
    expect(out.length).toBeLessThan(32000)
    expect(out).toContain('R'.repeat(1000))
    expect(out).toContain("Brief from Helper Bot's brain")
  })

  test('brief --soul: the memory index the rules import comes after them, and never pushes a rule out', async () => {
    const index = join(agentDir, 'memory', 'MEMORY.md')
    writeFileSync(index, '# Memory\n- Never use the big model unless asked.\n')
    writeFileSync(join(agentDir, 'AGENTS.md'), '# helperbot\n@SOUL.md\n@memory/MEMORY.md\n\n````\n```\n@memory/example.md\n```\n````\n- The last rule.\n')
    note('example.md', 'only an example\n')
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    expect(await run(['brief', '--soul'])).toBe(0)
    expect(out.indexOf('- The last rule.')).toBeGreaterThan(out.indexOf('I am a helper.'))
    expect(out.indexOf('- Never use the big model')).toBeGreaterThan(out.indexOf('- The last rule.'))
    expect(out.indexOf("Brief from Helper Bot's brain")).toBeGreaterThan(out.indexOf('- Never use the big model'))
    expect(out.split('I am a helper.').length).toBe(2)
    expect(out).not.toContain('@memory/MEMORY.md')
    expect(out).toContain('@memory/example.md')
    expect(out).not.toContain('only an example')
    // Everything huge: only the index is cut for the others, and it says so.
    writeFileSync(join(agentDir, 'SOUL.md'), 'S'.repeat(50000))
    writeFileSync(join(agentDir, 'AGENTS.md'), `@memory/MEMORY.md\n${'R'.repeat(13000)}\n- The last rule.\n`)
    writeFileSync(index, 'M'.repeat(50000))
    expect(await run(['brief', '--soul'])).toBe(0)
    expect(out).toContain('- The last rule.')
    expect(out).toContain('Cut here for length')
    expect(out.length).toBeLessThan(32000)
  })

  test('brief --soul: the shared index is in it, a file marked private is not, a secret is masked', async () => {
    mkdirSync(join(root, 'brain', 'shared', 'memory'), { recursive: true })
    writeFileSync(join(root, 'brain', 'shared', 'memory', 'MEMORY.md'), '- Shared rule: ask before a deploy.\n')
    writeFileSync(join(agentDir, 'memory', 'MEMORY.md'), `- Own rule: the big model needs a yes.\n- key: sk-${'a1'.repeat(12)}\n`)
    note('party.md', '---\nname: party\nprivate: true\n---\nthe surprise party\n')
    writeFileSync(join(agentDir, 'AGENTS.md'), '# helperbot\n@memory/MEMORY.md\n@memory/party.md\n@../../shared/memory/MEMORY.md\n')
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
    expect(await run(['brief', '--soul'])).toBe(0)
    expect(out).toContain('Own rule: the big model needs a yes.')
    expect(out).toContain('Shared rule: ask before a deploy.')
    expect(out).toContain('memory/party.md skipped (it is marked private)')
    expect(out).not.toContain('surprise party')
    expect(out).not.toContain('a1a1a1')
  })

  test('brief --soul: every cut says so with the file to read, and the whole stays in Codex\'s bytes, not characters', async () => {
    writeFileSync(join(agentDir, 'SOUL.md'), 'é soul\n'.repeat(3000))
    writeFileSync(join(agentDir, 'AGENTS.md'), `${'é rule\n'.repeat(4000)}@memory/MEMORY.md\n`)
    writeFileSync(join(agentDir, 'memory', 'MEMORY.md'), 'é index\n'.repeat(4000))
    await run(['link', 'helperbot', '--tool', 'codex'])
    expect(await run(['brief', '--soul'])).toBe(0)
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(32000)
    expect(out).not.toContain('\uFFFD')
    for (const f of ['SOUL.md', 'AGENTS.md', 'memory/MEMORY.md']) expect(out).toMatch(new RegExp(`Cut here for length: \\d+ of the \\d+ bytes of ${f} are not shown\\. Read them in ${join(agentDir, f)}`))
  })

  describe('the brain tools in .codex/config.toml', () => {
    const CONFIG = () => join(project, '.codex', 'config.toml')
    const OWNER = '# mine\nmodel = "example-1"\n\n[mcp_servers.docs]\ncommand = "docs-server"'

    test('one MCP server for the agent, the claims handed on; the owner\'s text comes back byte for byte', async () => {
      mkdirSync(join(project, '.codex'))
      writeFileSync(CONFIG(), OWNER)
      const before = snapshot(project)
      expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
      expect(readFileSync(CONFIG(), 'utf8').startsWith(OWNER)).toBe(true)
      const t = Bun.TOML.parse(readFileSync(CONFIG(), 'utf8')) as any
      expect(t.model).toBe('example-1')
      expect(t.mcp_servers.docs).toEqual({ command: 'docs-server' })
      expect(t.mcp_servers['seeyourai-brain']).toEqual({
        command: 'seeyourai', args: ['internal', 'brain-mcp', '--agent', 'helperbot'],
        env_vars: ['SEEYOURAI_HOME', 'SEEYOURAI_PORT', 'SEEYOURAI_BRAIN_ROOT', 'BOT_NAME', 'SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE', 'BOT_RESTRICTED'],
      })
      expect(await run(['unlink', '--dir', project])).toBe(0)
      expect(snapshot(project)).toEqual(before)
    })

    test('edited since link: only our block goes; a block with no end is STILL there and unlink says so, changing nothing', async () => {
      expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
      const linked = readFileSync(CONFIG(), 'utf8')
      writeFileSync(CONFIG(), linked.replace('# seeyourai brain link: end\n', ''))
      const broken = snapshot(project)
      expect(await run(['unlink', '--dir', project])).toBe(1)
      expect(out).toContain('take it out yourself')
      expect(snapshot(project)).toEqual(broken)
      writeFileSync(CONFIG(), `model = "example-2"\n${linked}\n[mcp_servers.later]\ncommand = "x"\n`)
      expect(await run(['unlink', '--dir', project])).toBe(0)
      expect(Bun.TOML.parse(readFileSync(CONFIG(), 'utf8')) as any).toEqual({ model: 'example-2', mcp_servers: { later: { command: 'x' } } })
      expect(existsSync(HOOKS())).toBe(false)
    })

    test('a config.toml that git tracks is left alone, the rest is linked, and link says what works', async () => {
      mkdirSync(join(project, '.codex'))
      writeFileSync(CONFIG(), OWNER)
      spawnSync('git', ['add', '.codex/config.toml'], { cwd: project })
      const before = snapshot(project)
      expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(0)
      expect(out).toContain('seeyourai brain search helperbot')
      expect(readFileSync(CONFIG(), 'utf8')).toBe(OWNER)
      expect(existsSync(HOOKS())).toBe(true)
      expect(await run(['unlink', '--dir', project])).toBe(0)
      expect(snapshot(project)).toEqual(before)
    })

    test('refused with nothing written: bad TOML, a server of that name, an inline table', async () => {
      mkdirSync(join(project, '.codex'))
      for (const [text, says] of [['model = ', 'not valid TOML'], ['[mcp_servers.seeyourai-brain]\ncommand = "x"\n', 'no record of'], ['mcp_servers = { docs = { command = "x" } }\n', 'inline table'], ['"mcp\\u005fservers" = { docs = { command = "x" } }\n', 'cannot add to']] as const) {
        writeFileSync(CONFIG(), text)
        const before = snapshot(project)
        expect(await run(['link', 'helperbot', '--tool', 'codex']), says).toBe(1)
        expect(out).toContain(says)
        expect(snapshot(project)).toEqual(before)
      }
    })
  })

  test('a .codex that is a link is refused with nothing written: it could be the global Codex folder or the team\'s', async () => {
    const elsewhere = join(project, '..', 'codex-elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    writeFileSync(join(elsewhere, 'config.toml'), 'model = "x"\n')
    symlinkSync(elsewhere, join(project, '.codex'))
    expect(await run(['link', 'helperbot', '--tool', 'codex'])).toBe(1)
    expect(out).toContain('a link to another place')
    expect(readFileSync(join(elsewhere, 'config.toml'), 'utf8')).toBe('model = "x"\n')
    expect(existsSync(join(elsewhere, 'hooks.json'))).toBe(false)
    rmSync(join(project, '.codex')); rmSync(elsewhere, { recursive: true })
  })

  test('a bare agent with neither soul nor rules gets just the brief', async () => {
    rmSync(join(agentDir, 'SOUL.md'))
    rmSync(join(agentDir, 'AGENTS.md'))
    writeFileSync(join(agentDir, 'AGENTS.md'), '')
    await run(['link', 'helperbot', '--tool', 'codex'])
    expect(await run(['brief', '--soul'])).toBe(0)
    expect(out.startsWith('Brief from')).toBe(true)
  })
})
