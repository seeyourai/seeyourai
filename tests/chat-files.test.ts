// File bubbles and downloads: the icon, and the name a file is saved under. The name is untrusted.

import { describe, expect, test } from 'bun:test'
import { extLabel, fileIcon, safeDownloadName } from '../src/ui/chat-files.ts'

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
