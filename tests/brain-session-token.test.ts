// Session tokens (src/brain-api/session-token.ts): an agent's own session reads its own brain through the daemon without a
// link; anything without a valid token is the unverified tool it was. Names are invented. The handler is called directly, so no
// socket is needed.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRAIN_WIRE_VERSION, TOKEN_FILE_ENV, brainSocketHandler, callBrain, giveSessionToken } from '../src/brain-api/index.ts'
import { dropSessionToken, issue, readTokenFile, tokenFileOf, verify } from '../src/brain-api/session-token.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { instanceEnv } from '../src/workers/instance.ts'
import { jobEnv } from '../src/workers/job-command.ts'
import { sdkJobEnv } from '../src/workers/job-sdk.ts'
import { removeDeclaration } from '../src/session/lifecycle.ts'
import { mkdtempSync } from './tmp'

const ID = (c: string) => `agent_${c.repeat(32)}`
const fm = (name: string, description: string, extra = '') => `---\nname: ${name}\ndescription: ${description}\n${extra}metadata:\n  type: project\n---\n`

let root = ''
let home = ''

function declare(name: string, id: string, extra = ''): string {
  const dir = join(root, 'b', 'agents', name)
  mkdirSync(join(dir, 'memory'), { recursive: true })
  writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD=claude\nBOT_ID=${id}\n${extra}`)
  writeFileSync(join(dir, 'memory', 'deploy-steps.md'), `${fm('deploy-steps', `How ${name} deploys`)}\nRun the release.\n`)
  writeFileSync(join(dir, 'memory', 'family-plans.md'), `${fm('family-plans', 'deploy plans', 'private: true\n')}\nnot for anyone else\n`)
  return dir
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'st-')))
  home = join(root, 'h')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(root, 'b', '.git'), { recursive: true })
  declare('helperbot', ID('1'))
  declare('otherbot', ID('2'))
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const tokenOf = (agent: string): string => readTokenFile(tokenFileOf(home, agent))
const call = async (fn: string, args: object, extra: object = {}): Promise<any> => {
  const req = new Request('http://localhost/brain', { method: 'POST', headers: { host: 'localhost' }, body: JSON.stringify({ v: BRAIN_WIRE_VERSION, fn, args, ...extra }) })
  return (await brainSocketHandler(home)(req)).json()
}
const own = (extra: object = {}) => call('find', { kind: 'note', agent: 'helperbot' }, extra)

describe('issuing', () => {
  test('a 0600 file in a 0700 folder, 32 random bytes as text; a new launch replaces it', () => {
    const r = issue(home, 'helperbot') as { path: string }
    expect(r.path).toBe(tokenFileOf(home, 'helperbot'))
    expect(statSync(r.path).mode & 0o777).toBe(0o600)
    expect(statSync(join(home, 'run', 'sessions')).mode & 0o777).toBe(0o700)
    const first = tokenOf('helperbot')
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    issue(home, 'helperbot')
    expect(tokenOf('helperbot')).not.toBe(first)
    expect(readdirSync(join(home, 'run', 'sessions'))).toEqual(['helperbot'])
  })
  test('a name that is not an agent name never becomes part of a path', () => {
    for (const bad of ['../x', 'a/b', '', '..', 'x.tmp']) expect('error' in issue(home, bad)).toBe(true)
    expect(existsSync(join(home, 'run', 'x'))).toBe(false)
  })
  test('a symlinked folder, a wrong-mode folder or a symlinked file: no token is issued or accepted', () => {
    const real = join(root, 'elsewhere')
    mkdirSync(real, { mode: 0o700 }); mkdirSync(join(home, 'run'), { recursive: true })
    symlinkSync(real, join(home, 'run', 'sessions'))
    expect('error' in issue(home, 'helperbot')).toBe(true)
    expect(readdirSync(real)).toEqual([])
    rmSync(join(home, 'run', 'sessions'))
    expect('path' in issue(home, 'helperbot')).toBe(true)
    const t = tokenOf('helperbot')
    chmodSync(join(home, 'run', 'sessions'), 0o755)
    expect(verify(home, t)).toBeNull()
    // A launch puts a wrong folder mode right, as the socket's folder is; the old token is never accepted while it was wrong.
    expect('path' in issue(home, 'helperbot')).toBe(true)
    expect(verify(home, t)).toBeNull()
    expect(verify(home, tokenOf('helperbot'))).toBe('helperbot')
    chmodSync(tokenFileOf(home, 'helperbot'), 0o644)
    expect(verify(home, t)).toBeNull()
    chmodSync(tokenFileOf(home, 'helperbot'), 0o600)
    rmSync(tokenFileOf(home, 'helperbot'))
    symlinkSync(join(root, 'elsewhere'), tokenFileOf(home, 'helperbot'))
    expect(verify(home, t)).toBeNull()
    expect(readTokenFile(tokenFileOf(home, 'helperbot'))).toBe('')
  })
  test('a link in place of the run folder: no token is issued or accepted', () => {
    issue(home, 'helperbot')
    const t = tokenOf('helperbot')
    renameSync(join(home, 'run'), join(root, 'moved'))
    symlinkSync(join(root, 'moved'), join(home, 'run'))
    expect(verify(home, t)).toBeNull()
    expect('error' in issue(home, 'helperbot')).toBe(true)
  })
  test('the launch step puts the PATH, never the token, in the environment; a failure goes on and says so without the token', async () => {
    const env: Record<string, string> = {}
    const lines: string[] = []
    expect(await giveSessionToken(home, 'helperbot', env, l => { lines.push(String(l)) })).toBe(true)
    expect(env[TOKEN_FILE_ENV]).toBe(tokenFileOf(home, 'helperbot'))
    expect(JSON.stringify(env)).not.toContain(tokenOf('helperbot'))
    const bad: Record<string, string> = { [TOKEN_FILE_ENV]: '/old/file' }
    expect(await giveSessionToken(home, '../evil', bad, l => { lines.push(String(l)) })).toBe(false)
    expect(bad[TOKEN_FILE_ENV]).toBeUndefined()
    expect(lines.join('\n')).toContain('no brain session token')
    expect(lines.join('\n')).not.toMatch(/[0-9a-f]{64}/)
  })
})

describe('the daemon', () => {
  test('a valid token reads its own brain with no link; private notes stay hidden', async () => {
    expect((await own()).error.code).toBe('refused')
    issue(home, 'helperbot')
    const r = await own({ token: tokenOf('helperbot') })
    expect(r.ok).toBe(true)
    expect(JSON.stringify(r)).toContain('deploy-steps')
    expect(JSON.stringify(r)).not.toContain('family-plans')
    const rd = await call('read', { kind: 'note', id: 'family-plans', agent: 'helperbot' }, { token: tokenOf('helperbot') })
    expect(rd.ok).toBe(false)
    expect((await call('get_agent', { agent: 'helperbot' }, { token: tokenOf('helperbot') })).ok).toBe(true)
  })
  test('a missing, wrong, empty or another agent\'s token is the unverified tool: refused, with no error of its own', async () => {
    issue(home, 'helperbot'); issue(home, 'otherbot')
    for (const token of [undefined, '', 'nope', 'a'.repeat(64), 7, null, tokenOf('otherbot')]) {
      const r = await own(token === undefined ? {} : { token })
      expect(r.ok).toBe(false)
      expect(r.error.code).toBe('refused')
    }
  })
  test('the refusal tells a session with no token to restart the agent', async () => {
    const r = await own()
    expect(r.error.next).toContain('seeyourai agent restart helperbot')
    expect(r.error.next).toContain('session tokens')
  })
  test('a narrowing claim wins over a valid token', async () => {
    issue(home, 'helperbot')
    const token = tokenOf('helperbot')
    for (const k of ['SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE', 'BOT_RESTRICTED']) {
      const r = await own({ token, limits: [k] })
      expect(r.error.code).toBe('refused')
      expect(r.error.next).not.toContain('agent restart')
    }
  })
  test('another agent\'s brain with a valid token and no link is refused; with its link it is read', async () => {
    issue(home, 'helperbot')
    const token = tokenOf('helperbot')
    expect((await call('find', { kind: 'note', agent: 'otherbot' }, { token })).error.code).toBe('refused')
    const dir = join(root, 'b', 'agents', 'otherbot')
    writeFileSync(join(home, 'brain-links.json'), JSON.stringify({ links: [{ agent: 'otherbot', agentId: ID('2'), agentDir: dir, tool: 'claude', dir: join(root, 's'), file: join(root, 's', 'SKILL.md'), sha256: 'x', at: 1 }] }))
    const r = await call('find', { kind: 'note', agent: 'otherbot' }, { token })
    expect(r.ok).toBe(true)
    expect(JSON.stringify(r)).not.toContain('family-plans')
  })
  test('a locked-down agent is refused even with its token, for its own brain and for another\'s', async () => {
    declare('lockedbot', ID('3'), 'PROVISIONED_PROFILE=viewer\n')
    issue(home, 'lockedbot')
    const token = tokenOf('lockedbot')
    const mine = await call('find', { kind: 'note', agent: 'lockedbot' }, { token })
    const theirs = await call('find', { kind: 'note', agent: 'otherbot' }, { token })
    expect(mine.ok).toBe(false)
    expect(theirs.ok).toBe(false)
  })
  test('a relaunch makes the old token stop working', async () => {
    issue(home, 'helperbot')
    const old = tokenOf('helperbot')
    expect((await own({ token: old })).ok).toBe(true)
    issue(home, 'helperbot')
    expect((await own({ token: old })).ok).toBe(false)
    expect((await own({ token: tokenOf('helperbot') })).ok).toBe(true)
  })
  test('a removed agent\'s token is worth nothing to a later agent of that name', async () => {
    issue(home, 'helperbot')
    const token = tokenOf('helperbot')
    declare('helperbot', ID('9'))
    expect(verify(home, token)).toBeNull()
    expect((await own({ token })).error.code).toBe('refused')
    rmSync(join(home, 'bots', 'helperbot.env'))
    expect(verify(home, token)).toBeNull()
    dropSessionToken(home, 'helperbot')
    expect(existsSync(tokenFileOf(home, 'helperbot'))).toBe(false)
    dropSessionToken(home, '../bots/otherbot.env')
    expect(existsSync(join(home, 'bots', 'otherbot.env'))).toBe(true)
  })
  test('removing an agent deletes its token', async () => {
    issue(home, 'helperbot'); issue(home, 'otherbot')
    await removeDeclaration(join(home, 'bots'), 'helperbot', null)
    expect(readdirSync(join(home, 'run', 'sessions'))).toEqual(['otherbot'])
  })
  test('list_agents: a locked-down agent\'s token is refused without its claim too', async () => {
    declare('lockedbot', ID('3'), 'PROVISIONED_PROFILE=viewer\n')
    issue(home, 'lockedbot'); issue(home, 'helperbot')
    expect((await call('list_agents', {}, { token: tokenOf('lockedbot') })).error.code).toBe('refused')
    expect((await call('list_agents', {}, { token: tokenOf('helperbot') })).ok).toBe(true)
  })
  test('the request cannot set the verified name itself', async () => {
    const r = await own({ session: 'helperbot', env: { BOT_NAME: 'helperbot' }, limits: ['BOT_NAME'] })
    expect(r.error.code).toBe('refused')
  })
  test('the token text appears in no reply', async () => {
    issue(home, 'helperbot')
    const token = tokenOf('helperbot')
    for (const r of [await own({ token }), await own({ token, limits: ['SEEYOURAI_JOB'] }), await call('find', { kind: 'note', agent: 'otherbot' }, { token }), await call('nope', {}, { token }), await call('remember', {}, { token })]) {
      expect(JSON.stringify(r)).not.toContain(token)
    }
  })
})

describe('the client', () => {
  const sendOf = async (env: Record<string, string>) => {
    const sent: string[] = []
    const post = async (_p: string, b: string) => { sent.push(b); return { status: 200, text: JSON.stringify({ v: '1.0', ok: true, result: {} }) } }
    await callBrain('find', { kind: 'note' }, { home, env, ensure: async () => 'running', post })
    return JSON.parse(sent[0]!)
  }
  test('it sends the file\'s text as token; an unreadable or absent file sends none', async () => {
    issue(home, 'helperbot')
    expect((await sendOf({ BOT_NAME: 'helperbot', [TOKEN_FILE_ENV]: tokenFileOf(home, 'helperbot') })).token).toBe(tokenOf('helperbot'))
    expect((await sendOf({ BOT_NAME: 'helperbot', [TOKEN_FILE_ENV]: join(root, 'missing') })).token).toBeUndefined()
    expect((await sendOf({ BOT_NAME: 'helperbot' })).token).toBeUndefined()
  })
})

describe('environments', () => {
  test('building a context does not replace a live session\'s token; childEnv drops an inherited path', async () => {
    issue(home, 'helperbot')
    const before = tokenOf('helperbot')
    const env = { PATH: '/usr/bin:/bin', SEEYOURAI_HOME: home, [TOKEN_FILE_ENV]: tokenFileOf(home, 'otherbot') }
    const ctx = await resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: join(home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot', env })
    expect(ctx.childEnv[TOKEN_FILE_ENV]).toBeUndefined()
    expect(tokenOf('helperbot')).toBe(before)
  })
  test('a job and a clone never get the variable', () => {
    const ambient = { HOME: '/home/demo', PATH: '/usr/bin', [TOKEN_FILE_ENV]: '/x/run/sessions/helperbot' }
    expect(jobEnv(ambient)[TOKEN_FILE_ENV]).toBeUndefined()
    expect(sdkJobEnv(ambient)[TOKEN_FILE_ENV]).toBeUndefined()
    expect(instanceEnv(ambient, { [TOKEN_FILE_ENV]: '/declared' }, { home: '/h', agentDir: '/d', agent: 'helperbot' })[TOKEN_FILE_ENV]).toBeUndefined()
  })
})
