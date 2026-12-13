// The web channel's `reply`: an unknown thread id is an error naming the real threads, not a silent "sent".

import { test, expect } from 'bun:test'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existingThreads, unknownThreadError } from '../channels/web/threads.ts'
import { mkdtempSync } from './tmp'

function setup(files: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'web-thread-'))
  mkdirSync(dir, { recursive: true })
  for (const f of files) writeFileSync(join(dir, f), '')
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test('an unknown thread is an error that names the real threads, and writes nothing', () => {
  const t = setup(['voice.jsonl', 'gardenbot-notes.jsonl'])
  try {
    const before = readdirSync(t.dir).sort()
    const e = unknownThreadError(t.dir, 'made-up')
    expect(e).toContain("no thread 'made-up'")
    expect(e).toContain('gardenbot-notes')
    expect(e).toContain('voice')
    expect(e).toContain('seeyourai instance start')
    expect(readdirSync(t.dir).sort()).toEqual(before)
  } finally { t.done() }
})

test('known threads, the default threads and instance threads are allowed', () => {
  const t = setup(['helperbot-chat.jsonl'])
  try {
    expect(unknownThreadError(t.dir, 'helperbot-chat')).toBeNull()
    expect(unknownThreadError(t.dir, 'voice')).toBeNull()
    expect(unknownThreadError(t.dir, 'main')).toBeNull()
    expect(unknownThreadError(t.dir, 'i-0a1b2c3d')).toBeNull()
    expect(unknownThreadError(t.dir, 'i-xyz')).not.toBeNull()
  } finally { t.done() }
})

test('a missing threads dir lists nothing and still allows voice', () => {
  expect(existingThreads('/nonexistent-demo-host/threads')).toEqual([])
  expect(unknownThreadError('/nonexistent-demo-host/threads', 'voice')).toBeNull()
})
