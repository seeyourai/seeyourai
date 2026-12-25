// "Sessions to clear": the sessions whose job has ended, also those whose commits did not come back (`notBack` names the branch). A session keeps showing as active on claude.ai
// until its owner archives it there; nothing here can do that, so the list only remembers which ones there are, in
// <home>/cloud/to-clear.json, until the owner says one is done.

import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { withMachineLock } from '../../lib/core/machine-lock.ts'
import { normalizeRepoUrl } from '../trusted-repos.ts'
import { SESSION_ID_RE, sessionLink } from './start.ts'
import type { CloudSessionToClear } from './view.ts'

export type ToClear = Omit<CloudSessionToClear, 'url'> & { account: string }
/** The newest are kept past this. */
const MAX = 1000

const file = (home: string) => join(home, 'cloud', 'to-clear.json')

const ok = (x: Partial<ToClear> | null): x is ToClear =>
  !!x && (x.notBack === undefined || (typeof x.notBack?.branch === 'string' && normalizeRepoUrl(x.notBack.repo) === x.notBack.repo)) && typeof x.session === 'string' && SESSION_ID_RE.test(x.session) && typeof x.account === 'string' && typeof x.job === 'string' && typeof x.title === 'string' && typeof x.endedAt === 'number'

/** The list as it is on disk; null when it is there and is damaged or cannot be read: only a missing file is an empty list. */
async function onDisk(home: string): Promise<ToClear[] | null> {
  try {
    const list = JSON.parse(await readFile(file(home), 'utf8')) as unknown
    return Array.isArray(list) ? list.filter(ok).sort((a, b) => b.endedAt - a.endedAt) : null
  } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null }
}

/** Every session on the list, the newest end first. */
export const loadToClear = async (home: string): Promise<ToClear[]> => await onDisk(home) ?? []

/** A list that cannot be used is never written over: it is kept beside the new one, so that no job's end has to wait for it. */
const change = (home: string, to: (list: ToClear[]) => ToClear[], log?: (line: string) => void): Promise<number> =>
  withMachineLock(join(home, 'cloud', 'to-clear.lock'), async () => {
    const read = await onDisk(home), before = read ?? [], after = to(before)
    await mkdir(dirname(file(home)), { recursive: true, mode: 0o700 })
    if (after === before) return 0
    if (!read) {
      const kept = `to-clear.unusable-${Date.now()}.json`
      await rename(file(home), join(dirname(file(home)), kept))
      log?.(`the list of cloud sessions to clear could not be used: it is kept as ${kept}, and a new one begun`)
    }
    await writeFileAtomic(file(home), JSON.stringify(after.slice(0, MAX)), { mode: 0o600 })
    return before.length - after.length
  })

/** Put these on the list; one that is there stays as it is, so it may be asked twice. */
export async function addToClear(home: string, add: readonly ToClear[], log?: (line: string) => void): Promise<void> {
  await change(home, list => {
    const fresh = add.filter(a => !list.some(x => x.session === a.session))
    return fresh.length ? [...fresh, ...list] : list
  }, log)
}

/** The owner has archived it: off the list. False when it was not on it. */
export async function takeOffToClear(home: string, account: string, session: string): Promise<boolean> {
  return await change(home, list => list.some(x => x.account === account && x.session === session) ? list.filter(x => !(x.account === account && x.session === session)) : list) > 0
}

export const toClearView = ({ account: _a, ...s }: ToClear): CloudSessionToClear => ({ ...s, url: sessionLink(s.session) })
