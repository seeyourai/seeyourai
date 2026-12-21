// A job reads back the large command output Claude Code saved for it: that folder is inside the worker's ~/.claude, which a
// job may not read, so only the job's own session folder there is opened, read-only. Invented folders and names only.

import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeProjectDir, denyAround, inside, jobSettings, openOwnDirs, privatePlaces } from '../src/workers/job-command.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'
import { mkdtemp } from './tmp.ts'

const temp = async (tag: string) => realpath(await mkdtemp(join(tmpdir(), `syai-tool-results-${tag}-`)))

/** Whether a Read/Edit/Write rule's path (`//abs/**` or `//abs`) covers `p`. */
const ruleCovers = (rule: string, p: string): boolean => {
  const m = /^(?:Read|Edit|Write)\(\/(\/.*?)(\/\*\*)?\)$/.exec(rule)
  return !!m && inside(p, m[1]!)
}

describe('a job reads back its own saved large output (Claude Code session folder)', () => {
  test('the folder is named after the working folder, as Claude Code names it', () => {
    expect(claudeProjectDir('/home/demo/.claude', '/home/demo/.seeyourai/jobs/j-abc_123')).toBe('/home/demo/.claude/projects/-home-demo--seeyourai-jobs-j-abc-123')
    expect(claudeProjectDir('/c', `/${'x'.repeat(201)}`)).toBeNull()
  })

  test('denyAround names every entry beside the way down, never the way itself', () => {
    const tree: Record<string, string[]> = {
      '/h/.claude': ['projects', 'settings.json', '.credentials.json', 'history.jsonl'],
      '/h/.claude/projects': ['-w-jobs-j-a', '-w-jobs-j-b', '-h-other-checkout'],
      '/h/.claude/projects/-w-jobs-j-a': ['memory'],
    }
    const out = denyAround({ root: '/h/.claude', own: '/h/.claude/projects/-w-jobs-j-a', list: d => tree[d] ?? [] })
    expect(out.sort()).toEqual(['/h/.claude/.credentials.json', '/h/.claude/history.jsonl', '/h/.claude/projects/-h-other-checkout', '/h/.claude/projects/-w-jobs-j-b', '/h/.claude/settings.json'])
    expect(denyAround({ root: '/h/.claude', own: '/elsewhere', list: () => ['x'] })).toEqual([])
  })

  test('the private ~/.claude leaves the list for its parts, is closed whole, and the own folder is the only one opened', () => {
    const jobDir = '/w/jobs/j-a'
    const own = claudeProjectDir('/h/.claude', jobDir)!
    const tree: Record<string, string[]> = { '/h/.claude': ['projects', '.credentials.json'], '/h/.claude/projects': ['-w-jobs-j-a', '-w-jobs-j-b'] }
    const listed = privatePlaces({ jobDir, userHome: '/h', seeyouraiHome: '/w', homeEntries: ['jobs', 'bots'], botDirs: [] })
    expect(listed).toContain('/h/.claude')
    const opened = openOwnDirs({ privateDirs: listed, own: [own], list: d => tree[d] ?? [] })
    expect(opened.closed).toEqual(['/h/.claude'])
    expect(opened.privateDirs).not.toContain('/h/.claude')
    expect(opened.privateDirs).toEqual(expect.arrayContaining(['/h/.claude/.credentials.json', '/h/.claude/projects/-w-jobs-j-b', '/h/.ssh', '/w/bots']))
    expect(opened.privateDirs.some(p => inside(own, p))).toBe(false)

    const s = jobSettings({ jobDir, privateDirs: opened.privateDirs, closedRoots: ['/w', '/w/jobs', ...opened.closed], ownReadDirs: [own] }) as {
      permissions: { allow: string[]; deny: string[] }
      sandbox: { filesystem: { allowRead: string[]; denyRead: string[]; allowWrite: string[] } }
    }
    // Readable by Claude Code's Read tool and by the job's commands; never writable by its commands.
    expect(s.permissions.allow).toContain(`Read(/${own}/**)`)
    expect(s.sandbox.filesystem.allowRead).toContain(own)
    expect(s.sandbox.filesystem.allowWrite).toEqual([jobDir])
    expect(s.permissions.deny.filter(r => ruleCovers(r, join(own, 'sess-1', 'tool-results', 'out.txt')))).toEqual([])
    // Another session's folder and the login stay closed to both.
    for (const other of ['/h/.claude/projects/-w-jobs-j-b/sess-2/tool-results/out.txt', '/h/.claude/.credentials.json']) {
      expect(s.permissions.deny.some(r => r.startsWith('Read(') && ruleCovers(r, other))).toBe(true)
      expect(s.permissions.allow.some(r => r.startsWith('Read(') && ruleCovers(r, other))).toBe(false)
    }
    // The sandbox still closes all of ~/.claude (a session started later included); the own folder is the one re-opened in it.
    expect(s.sandbox.filesystem.denyRead).toContain('/h/.claude')
    expect(s.sandbox.filesystem.allowRead.filter(p => inside(p, '/h/.claude'))).toEqual([own])
  })

  test('an own folder still inside a listed private place is not opened (its deny would win anyway)', () => {
    const s = jobSettings({ jobDir: '/w/jobs/j-a', privateDirs: ['/h/.claude'], ownReadDirs: ['/h/.claude/projects/-w-jobs-j-a'] }) as { permissions: { allow: string[] }; sandbox: { filesystem: Record<string, unknown> } }
    expect(s.permissions.allow.some(r => r.includes('.claude'))).toBe(false)
    expect(s.sandbox.filesystem.allowRead).toBeUndefined()
  })

  const realRun = async (preexisting: boolean) => {
    const home = await temp('worker')
    const user = await temp('user')
    const claude = join(user, '.claude')
    await mkdir(join(claude, 'projects', '-demo-other-checkout', 'sess-9', 'tool-results'), { recursive: true })
    await writeFile(join(claude, '.credentials.json'), '{"demo":"not real"}')
    const jobsOwn = claudeProjectDir(claude, join(home, 'jobs', 'j-friction01'))!
    if (preexisting) { await mkdir(join(jobsOwn, 'sess-old'), { recursive: true }); await writeFile(join(jobsOwn, 'sess-old', 'x.txt'), 'demo') }
    // A stand-in for the Agent SDK child: keeps the settings file it was given.
    const child = join(user, 'fake-sdk')
    await writeFile(child, `#!/bin/bash
S=""; while [ $# -gt 0 ]; do [ "$1" = "--settings" ] && S="$2"; shift; done
cp "$S" ${JSON.stringify(join(user, 'seen-settings.json'))}
cat > /dev/null
echo '{"type":"result","subtype":"success","is_error":false,"result":"ok","total_cost_usd":0.01,"usage":{"input_tokens":1,"output_tokens":1}}'
`)
    await chmod(child, 0o755)
    const link: JobLink = { report: async () => ({ cancel: false }), finish: async () => {} }
    const d = {
      home, tailnet: {} as never, claudeBin: '/bin/true', userHome: user, botDirs: [], toolServer: null,
      env: { PATH: process.env.PATH, HOME: user }, jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0003', from: 'this computer' }),
      beat: () => () => {}, log: () => {},
    } as unknown as RunDeps
    const payload: WorkerJobPayload = { id: 'j-friction01', prompt: 'demo', timeoutSec: 60, jobKey: 'k', runner: 'agent-sdk' }
    await runJob(payload, link, d, () => {})
    const s = JSON.parse(await readFile(join(user, 'seen-settings.json'), 'utf8')) as {
      permissions: { allow: string[]; deny: string[] }
      sandbox: { filesystem: { allowRead?: string[]; denyRead: string[] } }
    }
    const jobDir = join(home, 'jobs', payload.id) // gone after the run; home is a real path already
    const own = claudeProjectDir(claude, jobDir)!
    const saved = join(own, 'sess-1', 'tool-results', 'big.txt')
    if (preexisting) {
      // Fail closed: the folder already had files, so it is not opened at all and ~/.claude stays closed whole.
      expect(s.permissions.allow.some(r => r.includes(own))).toBe(false)
      expect((s.sandbox.filesystem.allowRead ?? []).some(p => inside(p, claude))).toBe(false)
    } else {
      expect(s.permissions.allow).toContain(`Read(/${own}/**)`)
      expect(s.sandbox.filesystem.allowRead).toContain(own)
      expect(s.permissions.deny.filter(r => ruleCovers(r, saved))).toEqual([])
    }
    expect(s.sandbox.filesystem.denyRead).toContain(claude)
    for (const other of [join(claude, 'projects', '-demo-other-checkout', 'sess-9', 'tool-results', 'x.txt'), join(claude, '.credentials.json')]) {
      expect(s.permissions.deny.some(r => r.startsWith('Read(') && ruleCovers(r, other))).toBe(true)
      expect((s.sandbox.filesystem.allowRead ?? []).some(p => inside(other, p))).toBe(false)
    }
  }
  test('a real job run on a worker: its settings open its own session folder and nothing else of ~/.claude', () => realRun(false))
  test('a real job run whose own session folder already holds files: not opened at all (allowRead would beat denyRead)', () => realRun(true))
})
