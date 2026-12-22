import { describe, expect, test } from 'bun:test'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isGuarded, realPathUnopened } from '../src/lib/system/guarded-places.ts'
import { seatbeltProfile } from '../src/workers/job-sandbox.ts'
import { mkdtempSync } from './tmp.ts'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'guarded-')))
const opened: string[] = []
/** The system's own realpath, which opens the place: every call is written down. */
const realpath = (p: string) => { opened.push(p); return realpathSync(p) }
const at = (p: string, o = {}) => { opened.length = 0; return realPathUnopened(p, { home, platform: 'darwin', realpath, drives: () => ['Demo Disk'], ...o }) }
const link = (name: string, to: string) => { symlinkSync(to, join(home, name)); return join(home, name) }

describe('the real path of a place macOS guards', () => {
  mkdirSync(join(home, 'Documents', 'plans'), { recursive: true })
  mkdirSync(join(home, 'code', 'app'), { recursive: true })
  writeFileSync(join(home, 'code', 'app', 'a.txt'), '')

  test('a link to another drive is read, never opened', () => {
    expect(at(link('disk', '/Volumes/Demo Disk'))).toBe('/Volumes/Demo Disk')
    expect(opened).toEqual([])
    expect(at(link('deep', '/Volumes/Demo Disk/work/x'))).toBe('/Volumes/Demo Disk/work/x')
    expect(opened).toEqual([])
  })
  test('the drive gets its name as the disk writes it, so a sandbox rule matches', () => {
    expect(at(link('small', '/volumes/demo disk/work'))).toBe('/Volumes/Demo Disk/work')
    expect(opened).toEqual([])
  })
  test('a link to a guarded home folder, straight or through a second link, is never opened', () => {
    expect(at(link('docs', join(home, 'Documents', 'plans')))).toBe(join(home, 'Documents', 'plans'))
    expect(opened).toEqual([])
    expect(at(link('again', 'docs'))).toBe(join(home, 'Documents', 'plans'))
    expect(opened).toEqual([])
    expect(at(join(home, 'again', 'inner'))).toBe(join(home, 'Documents', 'plans', 'inner'))
    expect(opened).toEqual([])
    expect(at(link('dots', 'code/../Documents'))).toBe(join(home, 'Documents'))
    expect(opened).toEqual([])
  })
  test('any other link still gets the system\'s own answer', () => {
    expect(at(link('app', 'code/app'))).toBe(join(home, 'code', 'app'))
    expect(opened).toEqual([join(home, 'app')])
    expect(at(join(home, 'app', 'a.txt'))).toBe(join(home, 'code', 'app', 'a.txt'))
  })
  test('a place that is no link is not opened, and one that is not there or a loop stays as named', () => {
    expect(at(join(home, 'code'))).toBe(join(home, 'code'))
    expect(at(join(home, 'nothing', 'here'))).toBe(join(home, 'nothing', 'here'))
    expect(opened).toEqual([])
    link('one', 'two')
    expect(at(link('two', 'one'))).toBe(join(home, 'two'))
  })
  test('Linux has no such questions: the system answers', () => {
    expect(at(join(home, 'docs'), { platform: 'linux' })).toBe(join(home, 'Documents', 'plans'))
    expect(opened).toEqual([join(home, 'docs')])
  })
  test('what counts as guarded', () => {
    for (const p of ['/Volumes/Demo Disk', join(home, 'Desktop'), join(home, 'library', 'x')]) expect(isGuarded(p, home)).toBe(true)
    for (const p of ['/Volumes', '/VolumesX/a', home, join(home, 'Desktops'), '/usr']) expect(isGuarded(p, home)).toBe(false)
  })
})

test.if(process.platform === 'darwin')('a sandbox rule for a link to another drive names the drive', () => {
  const p = join(home, 'gone')
  symlinkSync('/Volumes/no-such-demo-disk/work', p)
  expect(seatbeltProfile({ cwd: home, readDeny: [p], writeDirs: [home], env: {}, execAny: true }, { literals: [], subpaths: [] })).toContain('(deny file-read* (subpath "/Volumes/no-such-demo-disk/work"))')
})
