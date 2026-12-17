import { describe, expect, test } from 'bun:test'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_SESSION_ENV, exitIfNotAgentSession, isAgentSession } from '../src/lib/bot/agent-session.ts'
import { instanceEnv } from '../src/lib/jobs/instance.ts'
import { resumeReminderCommand } from '../src/commands/bot-folder.ts'
import { startChannelServer } from './channel-server.ts'

describe('the agent session marker', () => {
  test('only a marker that names the same agent counts', () => {
    expect(isAgentSession({ BOT_NAME: 'helperbot', [AGENT_SESSION_ENV]: 'helperbot' })).toBe(true)
    expect(isAgentSession({ BOT_NAME: 'helperbot' })).toBe(false)
    expect(isAgentSession({ [AGENT_SESSION_ENV]: 'helperbot' })).toBe(false)
    expect(isAgentSession({ BOT_NAME: 'helperbot', [AGENT_SESSION_ENV]: 'otherbot' })).toBe(false)
    expect(isAgentSession({ BOT_NAME: 'helperbot', [AGENT_SESSION_ENV]: '' })).toBe(false)
  })

  test('exitIfNotAgentSession exits 0 outside the session and does nothing inside it', () => {
    const codes: number[] = []
    expect(exitIfNotAgentSession('mail', { BOT_NAME: 'helperbot' }, c => { codes.push(c) })).toBe(true)
    expect(exitIfNotAgentSession('mail', { BOT_NAME: 'helperbot', [AGENT_SESSION_ENV]: 'helperbot' }, c => { codes.push(c) })).toBe(false)
    expect(codes).toEqual([0])
  })

  test('a clone is launched with the marker naming itself', () => {
    const env = instanceEnv({ HOME: '/h' }, {}, { home: '/sh', agentDir: '/d', agent: 'helperbot' })
    expect(env[AGENT_SESSION_ENV]).toBe('helperbot')
    expect(isAgentSession(env)).toBe(true)
  })

  test('the resume reminder hook prints only where the marker is set', async () => {
    const run = async (env: Record<string, string>) => {
      const p = Bun.spawn(['sh', '-c', resumeReminderCommand()], { env: { PATH: process.env.PATH!, ...env }, stdout: 'pipe', stderr: 'pipe' })
      return { out: await new Response(p.stdout).text(), code: await p.exited }
    }
    expect(await run({})).toEqual({ out: '', code: 0 })
    const live = await run({ [AGENT_SESSION_ENV]: 'helperbot' })
    expect(live.code).toBe(0)
    expect(live.out).toContain('Fresh session')
  })

  test('notify-restart and schedules-context print nothing and need no agent without the marker', async () => {
    for (const sub of ['notify-restart', 'schedules-context']) {
      const dir = await mkdtemp(join(tmpdir(), 'sya-plain-'))
      const p = Bun.spawn(['bun', join(import.meta.dir, '..', 'src', 'cli.ts'), 'internal', sub], {
        cwd: dir,
        env: { PATH: process.env.PATH!, HOME: dir, SEEYOURAI_HOME: join(dir, 'home'), BOT_NAME: 'helperbot' },
        stdout: 'pipe', stderr: 'pipe',
      })
      const out = await new Response(p.stdout).text()
      expect(await p.exited).toBe(0)
      expect(out).toBe('')
    }
  })
})

describe('channel servers outside the agent session', () => {
  for (const name of ['mail', 'web', 'scheduler', 'buzz']) {
    test(`${name} exits cleanly, exposes nothing and writes nothing without the marker`, async () => {
      const home = await mkdtemp(join(tmpdir(), 'sya-inert-'))
      // BOT_NAME set but no marker: the helper only adds the marker when asked, so set it empty to say "not the session".
      const s = startChannelServer(`channels/${name}/server.ts`, { BOT_NAME: 'helperbot', SEEYOURAI_AGENT_SESSION: '', SEEYOURAI_HOME: home, BOT_MAIL_DIR: join(home, 'mail') })
      await s.ended()
      expect(s.stderr()).toContain('not the agent')
      expect(s.sent()).toEqual([])
      expect(await s.proc.exited).toBe(0)
      expect(await readdir(home)).toEqual([])
    })
  }

  test('mail with the marker is live: it answers the handshake with its tools', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sya-live-'))
    const s = startChannelServer('channels/mail/server.ts', { BOT_NAME: 'helperbot', SEEYOURAI_HOME: home, BOT_MAIL_DIR: join(home, 'mail') })
    try {
      const r = await s.handshake()
      expect(r.serverInfo.name).toBe('mail')
      const tools = (await s.call('tools/list')).tools.map((t: { name: string }) => t.name)
      expect(tools).toContain('send_mail')
    } finally {
      await s.stop()
    }
  })
})
