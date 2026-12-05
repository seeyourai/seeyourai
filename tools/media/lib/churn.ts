// bun run media --check-churn [base]: for each picture in docs/media that changed against `base`
// (default origin/main), is the new one the same as the old to the eye (compare.ts)? A picture
// that only re-encoding changed is churn: it makes a pull request heavier and shows nothing new.
// Reads git and the files; no browser.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { compareRgba, decodeWebp, describe, dwebp } from './compare.ts'

const git = (repo: string, ...args: string[]) => {
  const p = Bun.spawnSync(['git', ...args], { cwd: repo, stdout: 'pipe', stderr: 'pipe' })
  if (p.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${p.stderr.toString().trim()}`)
  return p.stdout
}

/** The number of pictures that are churn (0 = fine), after printing a line for each changed one. */
export function checkChurn(repo: string, base = 'origin/main'): number {
  dwebp()
  const changed = git(repo, 'diff', '--name-only', '--diff-filter=M', base, '--', 'docs/media').toString().split('\n').filter(Boolean)
  if (!changed.length) {
    console.log(`no picture in docs/media changed against ${base}`)
    return 0
  }
  let churn = 0
  for (const file of changed) {
    const name = file.slice('docs/media/'.length)
    if (!file.endsWith('.webp')) {
      console.log(`${name.padEnd(36)} not checked (only .webp is compared)`)
      continue
    }
    if (!existsSync(join(repo, file))) continue
    const v = compareRgba(decodeWebp(git(repo, 'show', `${base}:${file}`)), decodeWebp(join(repo, file)))
    if (v.same) churn++
    console.log(`${name.padEnd(36)} ${v.same ? 'CHURN: the same to the eye, only the bytes changed' : describe(v)}`)
  }
  console.log(churn ? `\n${churn} picture(s) changed bytes but not looks: restore them (git checkout ${base} -- <file>)` : `\nevery changed picture changed to the eye`)
  return churn
}
