// A bot's Telegram pictures and files in its Chat: copied into the bot's own attachments store
// when the timeline is read, shown like web attachments, and never served from where they were.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { attachTelegramMedia, isSecretPath, MAX_BYTES, sniffMedia } from '../src/lib/channels/telegram-media.ts'
import { parseChannelActivity, type ChannelItem } from '../src/lib/claude/channel-activity.ts'
import { remoteActivityItems } from '../src/lib/channels/remote-chat-proxy.ts'
import { attachmentPath, attachmentsDir } from '../src/commands/chat.ts'
import { goneNote, mediaParts } from '../src/ui/chat-media.ts'
import { mkdtempSync } from './tmp'

// ChatThread.tsx uses DOM types; the tests' tsc program has none, so it is loaded by a path tsc does not follow.
const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
const { ChatThread } = (await import(CHAT_THREAD)) as { ChatThread: unknown }

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(40)])

let root = ''
let store = ''
let scratch = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tg-media-'))
  store = join(root, 'home', 'channels', 'helperbot', 'web', 'attachments')
  scratch = join(root, 'scratch')
  mkdirSync(scratch, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const item = (paths: string[], key = 'out tu1'): ChannelItem => ({
  key, ts: '2026-01-01T10:00:00.000Z', source: 'telegram', direction: 'out', text: 'here', files: paths.map(p => p.split('/').pop()!), paths,
})

describe('copying into the store', () => {
  test('a picture is copied, described, and the original path is gone from the item', () => {
    writeFileSync(join(scratch, 'oven.png'), PNG)
    const [out] = attachTelegramMedia([item([join(scratch, 'oven.png')])], store)
    expect(out!.paths).toBeUndefined()
    expect(out!.files).toBeUndefined()
    expect(out!.media).toHaveLength(1)
    const m = out!.media![0]!
    expect(m).toMatchObject({ name: 'oven.png', kind: 'image', size: PNG.length })
    expect(m.id).toMatch(/^tg-[0-9a-f]{20}\.png$/)
    expect(readFileSync(join(store, m.id!))).toEqual(PNG)
    expect(JSON.stringify(out)).not.toContain(scratch)
  })

  test('the type is the bytes, not the name: a png called .txt is a picture; an executable called .png is refused', () => {
    writeFileSync(join(scratch, 'a.txt'), PNG)
    writeFileSync(join(scratch, 'b.png'), Buffer.from('#!/bin/sh\necho hi\n'))
    const [out] = attachTelegramMedia([item([join(scratch, 'a.txt'), join(scratch, 'b.png')])], store)
    expect(out!.media![0]).toMatchObject({ kind: 'image' })
    expect(out!.media![0]!.id).toEndWith('.png')
    expect(out!.media![1]).toEqual({ name: 'b.png', note: 'skipped' })
    expect(readdirSync(store)).toHaveLength(1)
  })

  test('video, pdf and a text file are copied; text needs a text extension and no NUL', () => {
    writeFileSync(join(scratch, 'c.mp4'), MP4)
    writeFileSync(join(scratch, 'd.pdf'), '%PDF-1.4\nexample')
    writeFileSync(join(scratch, 'e.txt'), 'plain notes\n')
    writeFileSync(join(scratch, 'f.bin'), 'plain notes\n')
    writeFileSync(join(scratch, 'g.txt'), Buffer.from([65, 0, 66]))
    const [out] = attachTelegramMedia([item(['c.mp4', 'd.pdf', 'e.txt', 'f.bin', 'g.txt'].map(n => join(scratch, n)))], store)
    expect(out!.media!.map(m => m.kind ?? m.note)).toEqual(['video', 'file', 'file', 'skipped', 'skipped'])
  })

  test('over the size cap is refused, and copies nothing', () => {
    writeFileSync(join(scratch, 'big.png'), Buffer.concat([PNG, Buffer.alloc(MAX_BYTES)]))
    const [out] = attachTelegramMedia([item([join(scratch, 'big.png')])], store)
    expect(out!.media).toEqual([{ name: 'big.png', note: 'skipped' }])
    expect(existsSync(store)).toBe(false)
  })

  test('a file that is gone is named as missing', () => {
    const [out] = attachTelegramMedia([item([join(scratch, 'cleared.png')])], store)
    expect(out!.media).toEqual([{ name: 'cleared.png', note: 'missing' }])
    expect(goneNote({ note: 'missing' })).toBe('(no longer on this computer)')
  })

  test('read again, it finds its copy after the original is deleted, and copies nothing twice', () => {
    writeFileSync(join(scratch, 'oven.png'), PNG)
    const first = attachTelegramMedia([item([join(scratch, 'oven.png')])], store)[0]!.media![0]!
    rmSync(join(scratch, 'oven.png'))
    const again = attachTelegramMedia([item([join(scratch, 'oven.png')])], store)[0]!.media![0]!
    expect(again).toEqual(first)
    expect(readdirSync(store)).toEqual([first.id!])
  })

  test('a file in a credentials place is refused, also through a symlink', () => {
    const ssh = join(scratch, '.ssh')
    mkdirSync(ssh)
    writeFileSync(join(ssh, 'notes.txt'), 'x')
    writeFileSync(join(scratch, '.env'), 'TOKEN=abc')
    symlinkSync(join(ssh, 'notes.txt'), join(scratch, 'innocent.txt'))
    const [out] = attachTelegramMedia([item([join(ssh, 'notes.txt'), join(scratch, '.env'), join(scratch, 'innocent.txt')])], store)
    expect(out!.media!.every(m => m.note === 'skipped')).toBe(true)
    expect(existsSync(store)).toBe(false)
    expect(isSecretPath('/home/a/.seeyourai/bots/helperbot.env')).toBe(true)
    expect(isSecretPath('/home/a/.aws/credentials')).toBe(true)
    expect(isSecretPath('/tmp/scratch/chart.png')).toBe(false)
  })

  test('a directory, or an empty file, is not copied', () => {
    mkdirSync(join(scratch, 'dir.png'))
    writeFileSync(join(scratch, 'empty.png'), '')
    const [out] = attachTelegramMedia([item([join(scratch, 'dir.png'), join(scratch, 'empty.png')])], store)
    expect(out!.media!.every(m => m.note === 'skipped')).toBe(true)
  })

  test('an item with no files is returned as it was', () => {
    const plain: ChannelItem = { key: 'k', ts: '2026-01-01T10:00:00.000Z', source: 'telegram', direction: 'in', text: 'hi' }
    expect(attachTelegramMedia([plain], store)).toEqual([plain])
  })

  test('sniffMedia knows the types it shows', () => {
    expect(sniffMedia(PNG, 'x')?.ext).toBe('.png')
    expect(sniffMedia(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'x')?.ext).toBe('.jpg')
    expect(sniffMedia(Buffer.from('GIF89a'), 'x')?.ext).toBe('.gif')
    expect(sniffMedia(Buffer.from('RIFF\0\0\0\0WEBPVP8 '), 'x')?.ext).toBe('.webp')
    expect(sniffMedia(Buffer.from('<html><script>'), 'x.html')).toBeNull()
    expect(sniffMedia(Buffer.from('<svg xmlns=""/>'), 'x.svg')).toBeNull()
  })
})

describe('what the server serves', () => {
  test('only ids inside the store map to a file; a path from a transcript never does', () => {
    const home = join(root, 'home')
    const dir = attachmentsDir(home, 'helperbot')
    for (const bad of ['/etc/passwd', '../../../etc/passwd', '/tmp/scratch/oven.png']) {
      const p = attachmentPath(home, 'helperbot', bad)
      expect(p === null || (p.startsWith(dir + '/') && !p.slice(dir.length + 1).includes('/'))).toBe(true)
    }
    for (const bad of ['../x.png', '..', '.hidden', '']) {
      const p = attachmentPath(home, 'helperbot', bad)
      expect(p === null || p.startsWith(attachmentsDir(home, 'helperbot') + '/')).toBe(true)
    }
    expect(attachmentPath(home, 'helperbot', '.tmp-abc')).toBeNull()
  })

  test('the page builds its address from the id only, so a path in a name is no address', () => {
    const { parts, gone } = mediaParts('helperbot', [{ id: 'tg-aa.png', name: '../../etc/passwd', kind: 'image' }, { name: 'x.png', note: 'missing' }])
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ kind: 'image', url: '/api/chat/helperbot/attachments/tg-aa.png' })
    expect(gone).toEqual([{ name: 'x.png', note: 'missing' }])
    // a bot on another computer goes through the proxy's address
    expect((mediaParts('helperbot@demo-mac', [{ id: 'tg-aa.mp4', name: 'c', kind: 'video' }]).parts[0] as { url: string }).url).toBe('/api/chat/helperbot%40demo-mac/attachments/tg-aa.mp4')
  })
})

describe('what the transcript gives', () => {
  test('a reply names its files by path, and an inbound picture by image_path; the page never gets the path', () => {
    const at = '2026-01-01T10:00:00.000Z'
    const lines = [
      JSON.stringify({ type: 'user', message: { role: 'user', content: `<channel source="plugin:telegram:telegram" chat_id="1" user="Alex" image_path="/tmp/example/inbox/a.jpg" ts="${at}">\nlook\n</channel>` }, timestamp: at }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__plugin_telegram_telegram__reply', input: { chat_id: '1', text: 'ok', files: ['/tmp/example/b.png', 'relative.png'] } }] }, timestamp: at }),
    ].join('\n')
    const items = parseChannelActivity(lines)
    expect(items.find(i => i.direction === 'in')!.paths).toEqual(['/tmp/example/inbox/a.jpg'])
    expect(items.find(i => i.direction === 'out')!.paths).toEqual(['/tmp/example/b.png'])
  })

  test('a peer cannot smuggle an id or a path: only ids the attachments route accepts pass', () => {
    const raw = [{ key: 'k', ts: 't', source: 'telegram', direction: 'out', text: 'x', paths: ['/etc/passwd'], media: [
      { id: 'tg-ab12.png', name: 'a.png', kind: 'image', size: 5 },
      { id: '../../etc/passwd', name: 'b.png', kind: 'image' },
      { name: 'c.png', note: 'missing' },
      { id: 'tg-ab12.png', name: 'd', kind: 'script', size: -1 },
    ] }]
    const [it] = remoteActivityItems(raw, 10)
    expect((it as unknown as Record<string, unknown>).paths).toBeUndefined()
    expect(it!.media).toEqual([
      { id: 'tg-ab12.png', name: 'a.png', kind: 'image', size: 5 },
      { name: 'b.png', kind: 'image', note: 'skipped' },
      { name: 'c.png', note: 'missing' },
      { id: 'tg-ab12.png', name: 'd' },
    ])
  })
})

describe('the bubble', () => {
  const others: ChannelItem[] = [{
    key: 'o1', ts: '2026-01-01T10:00:00.000Z', source: 'telegram', direction: 'out', text: 'Here you go', operator: true,
    media: [
      { id: 'tg-aa.png', name: 'one.png', kind: 'image', size: 10 },
      { id: 'tg-bb.png', name: 'two.png', kind: 'image', size: 10 },
      { id: 'tg-cc.mp4', name: 'clip.mp4', kind: 'video', size: 10 },
      { id: 'tg-dd.pdf', name: 'plan.pdf', kind: 'file', size: 2048 },
      { name: 'old.png', note: 'missing' },
    ],
  }]
  const html = renderToStaticMarkup(createElement(ChatThread as never, { bot: 'helperbot', thread: 't', lines: [], others, filter: 'all', youLabel: 'you', botLabel: 'helperbot' }))

  test('pictures are an album of <img>, a video a player, a file a download with its name', () => {
    expect(html).toContain('Telegram')
    expect(html).toContain('chat-album')
    expect(html).toContain('src="/api/chat/helperbot/attachments/tg-aa.png"')
    expect(html).toContain('src="/api/chat/helperbot/attachments/tg-bb.png"')
    expect(html).toMatch(/<video[^>]*src="\/api\/chat\/helperbot\/attachments\/tg-cc\.mp4"/)
    expect(html).toContain('href="/api/chat/helperbot/attachments/tg-dd.pdf?name=plan.pdf"')
    expect(html).toContain('plan.pdf')
  })

  test('a file that is gone shows its name and says so', () => {
    expect(html).toContain('old.png (no longer on this computer)')
  })

  test('a single picture is inline', () => {
    const one = renderToStaticMarkup(createElement(ChatThread as never, { bot: 'helperbot', thread: 't', lines: [], others: [{ ...others[0]!, media: [others[0]!.media![0]!] }], filter: 'all' }))
    expect(one).toContain('<img')
    expect(one).not.toContain('chat-album')
  })
})
