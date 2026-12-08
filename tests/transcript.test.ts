// The transcript reader is how the doctor gets a RELIABLE, cooperation-free
// witness that a mail message actually entered an agent's context (vs scraping
// the racy tmux pane). Tested against a realistic fixture .jsonl shaped like
// Claude Code's real session log.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { escapeCwd, transcriptDir, activeTranscript, fileSize, scanInjection } from '../src/lib/claude/transcript.ts'
import { mkdtemp } from './tmp'

describe('escapeCwd', () => {
  test('replaces every non-alphanumeric character with "-" (Claude Code project-dir scheme)', () => {
    expect(escapeCwd('/home/demo/Development/demo-project')).toBe('-home-demo-Development-demo-project')
    expect(escapeCwd('/home/demo/.worktrees/bot')).toBe('-home-demo--worktrees-bot')
    expect(escapeCwd('/home/demo/agents/my_agent')).toBe('-home-demo-agents-my-agent')
    expect(escapeCwd('/home/demo/My Agents/bot@home+1.0_dev')).toBe('-home-demo-My-Agents-bot-home-1-0-dev')
  })
})

// A transcript line as Claude Code writes it for an injected mail message.
const channelLine = (nonce: string, ts: string) =>
  JSON.stringify({
    type: 'user',
    message: { role: 'user', content: `<channel source="mail" from="mail-doctor" to="bot" subject="mail doctor health check" id="${nonce}" ts="${ts}" hops="1">\nMAIL-PROBE-DO-NOT-ACT ${nonce}` },
    timestamp: ts,
    uuid: 'u1',
  })

describe('locating + scanning a transcript', () => {
  let root: string
  const CWD = '/Users/fixture/Development/fixture-bot'
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'syai-transcript-'))
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('transcriptDir finds the exact escaped dir', async () => {
    await mkdir(join(root, escapeCwd(CWD)), { recursive: true })
    expect(transcriptDir(CWD, root)).toBe(join(root, escapeCwd(CWD)))
  })

  test('transcriptDir tolerates prefix drift (matches by suffix)', async () => {
    // Simulate a project dir with an extra prefix segment.
    const drifted = 'extra' + escapeCwd(CWD)
    await mkdir(join(root, drifted), { recursive: true })
    expect(transcriptDir(CWD, root)).toBe(join(root, drifted))
  })

  test('transcriptDir and activeTranscript find paths with _, space, @, +, . and mixed case', async () => {
    const special = '/home/demo/My Agents/my_agent@home+1.0'
    const dir = join(root, '-home-demo-My-Agents-my-agent-home-1-0')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 's.jsonl'), 'x\n')
    expect(transcriptDir(special, root)).toBe(dir)
    expect(activeTranscript(special, root)).toBe(join(dir, 's.jsonl'))
  })

  test('activeTranscript picks the most recently modified .jsonl', async () => {
    const dir = join(root, escapeCwd(CWD))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'old.jsonl'), 'x\n')
    await new Promise(r => setTimeout(r, 10))
    await writeFile(join(dir, 'new.jsonl'), 'y\n')
    expect(activeTranscript(CWD, root)).toBe(join(dir, 'new.jsonl'))
  })

  test('scanInjection finds the probe and returns its injection timestamp', async () => {
    const dir = join(root, escapeCwd(CWD))
    await mkdir(dir, { recursive: true })
    const f = join(dir, 's.jsonl')
    const nonce = 'deadbeefcafe'
    const ts = '2026-01-14T04:00:00.500Z'
    await writeFile(f, `${JSON.stringify({ type: 'user', message: { content: 'unrelated earlier turn' }, timestamp: 't0' })}\n${channelLine(nonce, ts)}\n`)
    expect(scanInjection(f, nonce).ts).toBe(ts)
  })

  test('scanInjection only reads content AFTER the given offset (no straddle, no false hit on old data)', async () => {
    const dir = join(root, escapeCwd(CWD))
    await mkdir(dir, { recursive: true })
    const f = join(dir, 's.jsonl')
    const nonce = 'abc123def456'
    // Pre-existing content that happens to mention the nonce must NOT count if it
    // is before the offset we start scanning from.
    const pre = `${channelLine(nonce, '2026-01-14T03:00:00.000Z')}\n`
    await writeFile(f, pre)
    const offset = fileSize(f) // capture BEFORE the "probe" is appended
    expect(scanInjection(f, nonce, offset).ts).toBeNull() // nothing new yet

    const ts = '2026-01-14T04:00:00.900Z'
    await writeFile(f, pre + channelLine(nonce, ts) + '\n')
    expect(scanInjection(f, nonce, offset).ts).toBe(ts) // now the appended line is found
  })

  test('a missing transcript is null, never a throw', () => {
    expect(activeTranscript('/no/such/dir', root)).toBeNull()
    expect(scanInjection(join(root, 'nope.jsonl'), 'x').ts).toBeNull()
  })
})
