// The size of each section of the code, as docs/ARCHITECTURE.md shows it.
//
//   bun scripts/code-size.ts
//
// Prints a Markdown table: each section, its folders, and its lines of code (no blank lines, no tests),
// rounded to hundreds. Counted: .ts, .tsx, .js, .css and .py files under src/, without *.test.* files and
// without vendored files. tests/architecture.test.ts checks that every folder in src/ is in exactly one section.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** The sections of docs/ARCHITECTURE.md, in its order, and the folders of src/ in each. `.` is the loose files in src/. */
export const SECTIONS: ReadonlyArray<{ name: string; folders: readonly string[] }> = [
  { name: 'Brain and its care', folders: ['brain', 'brain-care', 'reminders', 'skills', 'backup'] },
  { name: 'Link', folders: ['link', 'brain-api'] },
  { name: 'AI programs', folders: ['harness', 'ai-setup', 'plan', 'lib/claude'] },
  { name: 'Keeping agents on', folders: ['agents', 'agent-settings', 'new-agent', 'session', 'screen', 'service', 'clock', 'update', 'host', 'lib/bot'] },
  { name: 'Reaching the owner', folders: ['chat', 'channels', 'mail', 'telegram', 'buzz', 'voice', 'journal', 'notifications', 'owner', 'history', 'canvas', 'pictures', 'lib/gateway', 'lib/channels'] },
  { name: 'Schedules and board', folders: ['schedules', 'calendar', 'board'] },
  { name: 'Helpers on other computers', folders: ['workers', 'api-keys', 'instances', 'computers', 'keep-tailscale', 'portal'] },
  { name: 'Safety', folders: ['access', 'permissions', 'exposure'] },
  { name: 'Dashboard', folders: ['ui', 'reports'] },
  { name: 'Shared browser and computer info', folders: ['browser', 'insights'] },
  { name: 'Commands and shared basics', folders: ['.', 'commands', 'cli', 'lib/core', 'lib/system', 'migrations', 'templates'] },
]

const SRC = join(import.meta.dir, '..', 'src')
const CODE = /\.(ts|tsx|js|css|py)$/

/** The folders of src/ a section can name: each top folder, and each folder of src/lib (lib itself holds only those). */
export function srcFolders(src = SRC): string[] {
  const dirs = (d: string) => readdirSync(join(src, d)).filter(n => statSync(join(src, d, n)).isDirectory())
  return ['.', ...dirs('.').flatMap(n => (n === 'lib' ? dirs('lib').map(l => `lib/${l}`) : [n]))]
}

/** Lines that are not blank, in the code files of one folder (`.`: only the files directly in src/). */
export function linesIn(folder: string, src = SRC): number {
  const count = (abs: string, deep: boolean): number => {
    let n = 0
    for (const name of readdirSync(abs)) {
      const p = join(abs, name)
      if (statSync(p).isDirectory()) {
        if (deep && name !== 'vendor') n += count(p, true)
      } else if (CODE.test(name) && !/\.test\.[jt]sx?$/.test(name)) {
        n += readFileSync(p, 'utf8').split('\n').filter(l => l.trim() !== '').length
      }
    }
    return n
  }
  return count(join(src, folder), folder !== '.')
}

const hundreds = (n: number) => (Math.round(n / 100) * 100).toLocaleString('en-US')

export function sizeTable(src = SRC): string {
  const rows = SECTIONS.map(s => ({ ...s, lines: s.folders.reduce((sum, f) => sum + linesIn(f, src), 0) }))
  const total = rows.reduce((sum, r) => sum + r.lines, 0)
  return [
    '| Section | Folders in `src/` | Lines |',
    '|---|---|---:|',
    ...rows.map(r => `| ${r.name} | ${r.folders.map(f => (f === '.' ? '`cli.ts`, `binary.ts`' : `\`${f}\``)).join(', ')} | ${hundreds(r.lines)} |`),
    `| **All** | | **${hundreds(total)}** |`,
  ].join('\n')
}

if (import.meta.main) console.log(sizeTable())
