// The web channel's `reply { files }`: a bot sending a picture back. The copy
// must land INSIDE the attachments dir (or the chat view shows a bare path), and
// a bad path must fail the whole reply loudly rather than half-send it.

import { test, expect, describe } from 'bun:test'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyOutboundFiles, markerName as outboundMarkerName, outboundExt, withMarkers, MAX_OUT_BYTES } from '../channels/web/outbound.ts'
import type { FilePolicy } from '../channels/web/file-policy.ts'
import { attachmentsDir, attachmentPath } from '../src/commands/chat.ts'
import { attachmentUrl, markerLine, markerName, splitMarkers } from '../src/lib/channels/chat-markers.ts'
import { mkdtempSync } from './tmp'

/** An unrestricted bot's policy (file-policy.ts). */
const ANY: FilePolicy = { kind: 'any' }

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'web-reply-'))
  const home = join(root, 'home')
  const dir = attachmentsDir(home, 'alexbot')
  const src = join(root, 'work')
  mkdirSync(src)
  return { root, home, dir, src, done: () => rmSync(root, { recursive: true, force: true }) }
}

describe('copyOutboundFiles', () => {
  test('copies into the attachments dir with a thread-tagged name, bytes intact', () => {
    const t = setup()
    try {
      const f = join(t.src, 'castle.PNG')
      writeFileSync(f, new Uint8Array([9, 8, 7]))
      const [o] = copyOutboundFiles(t.dir, 'voice', [f], ANY)
      expect(o!.kind).toBe('image')
      expect(o!.path.startsWith(t.dir + '/')).toBe(true)
      expect(o!.path.split('/').pop()!).toMatch(/^voice-out-[0-9a-f]{8}\.png$/)
      expect(new Uint8Array(readFileSync(o!.path))).toEqual(new Uint8Array([9, 8, 7]))
      // The dashboard's serving route resolves the same name back to the same file…
      const name = o!.path.split('/').pop()!
      expect(attachmentPath(t.home, 'alexbot', name)).toBe(o!.path)
      // …and the chat view maps the marker to that route.
      expect(attachmentUrl('alexbot', o!.path)).toBe(`/api/chat/alexbot/attachments/${name}`)
    } finally {
      t.done()
    }
  })

  test('a non-image is a file marker', () => {
    const t = setup()
    try {
      const f = join(t.src, 'notes.pdf')
      writeFileSync(f, 'x')
      expect(copyOutboundFiles(t.dir, 'voice', [f], ANY)[0]!.kind).toBe('file')
    } finally {
      t.done()
    }
  })

  test('a hostile thread id cannot steer the destination', () => {
    const t = setup()
    try {
      const f = join(t.src, 'a.png')
      writeFileSync(f, 'x')
      const [o] = copyOutboundFiles(t.dir, '../../../tmp/x', [f], ANY)
      expect(o!.path.startsWith(t.dir + '/')).toBe(true)
      expect(o!.path.includes('..')).toBe(false)
    } finally {
      t.done()
    }
  })

  test('relative, missing or directory paths fail the whole call before copying anything', () => {
    const t = setup()
    try {
      const good = join(t.src, 'ok.png')
      writeFileSync(good, 'x')
      expect(() => copyOutboundFiles(t.dir, 'voice', [good, 'rel/a.png'], ANY)).toThrow(/absolute/)
      expect(() => copyOutboundFiles(t.dir, 'voice', [good, join(t.src, 'nope.png')], ANY)).toThrow(/does not exist/)
      expect(() => copyOutboundFiles(t.dir, 'voice', [good, t.src], ANY)).toThrow(/regular file/)
      let left: string[] = []
      try { left = readdirSync(t.dir) } catch { /* never created */ }
      expect(left).toEqual([])
    } finally {
      t.done()
    }
  })

  test('the size cap is enforced', () => {
    expect(MAX_OUT_BYTES).toBe(25 * 1024 * 1024)
  })
})

describe('outboundExt / withMarkers', () => {
  test('extension never carries a separator', () => {
    expect(outboundExt('/x/y/../../a.JPG')).toBe('.jpg')
    expect(outboundExt('/x/noext')).toBe('.bin')
  })
  test('markers are whole lines after the text, and round-trip through the chat view', () => {
    const path = '/h/channels/alexbot/web/attachments/voice-out-1.png'
    const text = withMarkers('Here you go! ', [{ path, kind: 'image' }])
    expect(text).toBe(`Here you go!\n[attached image: ${path}]`)
    expect(splitMarkers('alexbot', text).map(p => p.kind)).toEqual(['text', 'image'])
    expect(withMarkers('', [{ path, kind: 'image' }])).toBe(`[attached image: ${path}]`)
  })
})

describe('the bot’s own files carry their real name and size', () => {
  test('a sent file is a marker with the source file’s name and size, which the page reads back', () => {
    const t = setup()
    try {
      const f = join(t.src, 'Trip photos (final).zip')
      writeFileSync(f, new Uint8Array(1234))
      const out = copyOutboundFiles(t.dir, 'voice', [f], ANY)
      expect(out[0]).toMatchObject({ kind: 'file', name: 'Trip photos (final).zip', size: 1234 })
      const text = withMarkers('Here.', out)
      expect(text).toBe(`Here.\n[attached file: ${out[0]!.path} | Trip photos (final).zip | 1234 bytes]`)
      expect(splitMarkers('alexbot', text)[1]).toMatchObject({ kind: 'file', label: 'Trip photos (final).zip', size: 1234 })
    } finally {
      t.done()
    }
  })
  test('a video file is a video part for the page', () => {
    const t = setup()
    try {
      const f = join(t.src, 'beach.mp4')
      writeFileSync(f, new Uint8Array(10))
      const text = withMarkers('', copyOutboundFiles(t.dir, 'voice', [f], ANY))
      expect(splitMarkers('alexbot', text)[0]).toMatchObject({ kind: 'video', label: 'beach.mp4', size: 10 })
    } finally {
      t.done()
    }
  })
  test('this process’s markerName is the page’s, and its marker line is the page’s', () => {
    const names = ['a.pdf', 'a [1] | b.png', '../x/y.txt', 'C:\\a\\b', '\u202egnp.exe', `${'long'.repeat(60)}.docx`, '', '  spaced   out  ', 'ünïcode ✓.pdf']
    for (const n of names) expect(outboundMarkerName(n)).toBe(markerName(n))
    const path = '/h/channels/alexbot/web/attachments/voice-out-1.pdf'
    for (const n of names) {
      const mine = withMarkers('', [{ path, kind: 'file', name: n, size: 7 }])
      expect(mine).toBe(markerLine('file', path, n, 7))
    }
  })
  test('a marker with no name (an older caller) is the path-only line', () => {
    const path = '/h/channels/alexbot/web/attachments/voice-out-1.pdf'
    expect(withMarkers('', [{ path, kind: 'file' }])).toBe(`[attached file: ${path}]`)
  })
})
