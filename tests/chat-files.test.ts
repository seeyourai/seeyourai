// File bubbles and downloads: the icon, and the name a file is saved under. The name is untrusted.

import { describe, expect, test } from 'bun:test'
import { attachmentDownloadUrl, capText, codeLang, collapsedText, extLabel, looksBinary, fileIcon, PREVIEW_COLLAPSED_LINES, PREVIEW_MAX_BYTES, previewKind, safeDownloadName } from '../src/ui/chat-files.ts'

describe('fileIcon', () => {
  test('by extension, any case', () => {
    expect(fileIcon('report.PDF')).toBe('📕')
    expect(fileIcon('budget.xlsx')).toBe('📊')
    expect(fileIcon('notes.txt')).toBe('📄')
    expect(fileIcon('photos.zip')).toBe('🗜')
    expect(fileIcon('clip.mkv')).toBe('🎞')
    expect(fileIcon('song.flac')).toBe('🎵')
    expect(fileIcon('IMG_1.heic')).toBe('🖼')
  })
  test('anything unknown, or no extension, is a paperclip', () => {
    expect(fileIcon('thing.qzx')).toBe('📎')
    expect(fileIcon('README')).toBe('📎')
    expect(fileIcon('')).toBe('📎')
  })
})

describe('extLabel', () => {
  test('capitals, or nothing', () => {
    expect(extLabel('a.pdf')).toBe('PDF')
    expect(extLabel('noext')).toBe('')
  })
})

describe('safeDownloadName', () => {
  test('a plain name is kept, spaces and all', () => {
    expect(safeDownloadName('Quarterly report (final).pdf')).toBe('Quarterly report (final).pdf')
  })
  test('no path, no traversal, no leading dot', () => {
    expect(safeDownloadName('../../etc/passwd')).toBe('_.._etc_passwd')
    expect(safeDownloadName('/etc/cron.d/x')).toBe('_etc_cron.d_x')
    expect(safeDownloadName('..\\..\\win.ini')).toBe('_.._win.ini')
    expect(safeDownloadName('.bashrc')).toBe('bashrc')
    expect(safeDownloadName('...')).toBe('file')
  })
  test('characters a file system or a shell dislikes are replaced', () => {
    expect(safeDownloadName('a:b*c?d"e<f>g.txt')).toBe('a_b_c_d_e_f_g.txt')
  })
  test('control, bidi and newline characters cannot reorder or break the name', () => {
    const n = safeDownloadName('evil‮gnp.exe\r\nContent-Type: x')
    expect(n).not.toMatch(/[‮\r\n]/)
  })
  test('markup stays as text: it is only ever a download attribute or a text child', () => {
    expect(safeDownloadName('<img src=x onerror=alert(1)>.png')).toBe('_img src=x onerror=alert(1)_.png')
  })
  test('nothing usable falls back to the stored name, then to "file"', () => {
    expect(safeDownloadName('', 'voice-ab12.pdf')).toBe('voice-ab12.pdf')
    expect(safeDownloadName(undefined, '')).toBe('file')
    expect(safeDownloadName('   ', '..')).toBe('file')
  })
  test('length is capped, extension kept', () => {
    const n = safeDownloadName(`${'x'.repeat(500)}.docx`)
    expect(n.length).toBeLessThanOrEqual(120)
    expect(n).toEndWith('.docx')
  })
})

describe('previewKind / codeLang', () => {
  test('markdown, plain text and code by extension, any case', () => {
    expect(previewKind('notes.md')).toBe('markdown')
    expect(previewKind('README.MARKDOWN')).toBe('markdown')
    expect(previewKind('todo.txt')).toBe('text')
    expect(previewKind('run.log')).toBe('text')
    expect(previewKind('main.ts')).toBe('code')
    expect(previewKind('data.JSON')).toBe('code')
    expect(codeLang('main.ts')).toBe('typescript')
    expect(codeLang('a.py')).toBe('python')
    expect(codeLang('notes.txt')).toBe('')
  })
  test('pictures, PDFs, archives, audio and names with no extension are not previewed', () => {
    for (const n of ['a.png', 'a.pdf', 'a.zip', 'a.mp3', 'a.webm', 'README', '', 'a.svg', 'a.md.exe']) expect(previewKind(n)).toBeNull()
  })
})

describe('capText', () => {
  const enc = (s: string) => new TextEncoder().encode(s)
  test('a small file comes whole and is not cut', () => {
    expect(capText(enc('hello'))).toEqual({ text: 'hello', cut: false })
  })
  test('a file over the cap is cut at the cap and says so', () => {
    const r = capText(enc('a'.repeat(PREVIEW_MAX_BYTES + 500)))
    expect(r.cut).toBe(true)
    expect(r.text.length).toBe(PREVIEW_MAX_BYTES)
  })
  test('a server that says there is more (a 206) marks it cut even when the bytes fit', () => {
    expect(capText(enc('abc'), 10, true).cut).toBe(true)
  })
  test('a multi-byte character cut in half at the end is dropped, not shown as a bad character', () => {
    const r = capText(enc('ab€'), 4)
    expect(r).toEqual({ text: 'ab', cut: true })
  })
  test('the cap is 64 KB', () => {
    expect(PREVIEW_MAX_BYTES).toBe(65536)
  })
})

describe('collapsedText', () => {
  test('a short text is shown whole', () => {
    expect(collapsedText('a\nb')).toEqual({ text: 'a\nb', more: false })
  })
  test('a long one shows its first lines and says there is more', () => {
    const r = collapsedText(Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'))
    expect(r.more).toBe(true)
    expect(r.text.split('\n')).toHaveLength(PREVIEW_COLLAPSED_LINES)
  })
  test('one huge line is cut by characters', () => {
    const r = collapsedText('x'.repeat(5000))
    expect(r.more).toBe(true)
    expect(r.text.length).toBe(800)
  })
})

describe('looksBinary', () => {
  test('text is not; a NUL byte is; mostly undecodable bytes are', () => {
    expect(looksBinary(new TextEncoder().encode('héllo wörld € text'))).toBe(false)
    expect(looksBinary(new Uint8Array())).toBe(false)
    expect(looksBinary(new Uint8Array([104, 105, 0, 106]))).toBe(true)
    expect(looksBinary(new Uint8Array(200).fill(0xff))).toBe(true)
  })
})

describe('attachmentDownloadUrl', () => {
  test('unchanged when no label is given; appends ?name= when given', () => {
    const base = '/api/chat/helperbot/attachments/voice-00000011.pdf'
    expect(attachmentDownloadUrl(base)).toBe(base)
    expect(attachmentDownloadUrl(base, '')).toBe(base)
    expect(attachmentDownloadUrl(base, 'Ferry timetable.pdf')).toBe(`${base}?name=Ferry%20timetable.pdf`)
    expect(attachmentDownloadUrl(`${base}?v=1`, 'Ferry timetable.pdf')).toBe(`${base}?v=1&name=Ferry%20timetable.pdf`)
  })
})
