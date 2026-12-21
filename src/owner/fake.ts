// The owner, in memory: for a test of code that has something to say. tests/owner-door.test.ts holds it to the same promises.

import type { AlertOptions, Owner } from './index.ts'

export interface FakeOwner extends Owner {
  /** What the owner was told, oldest first. */
  told: string[]
  alert(text: string, o: Pick<AlertOptions, 'dedupKey' | 'cooldownMs'>): Promise<boolean>
}

export function fakeOwner(o: { reachable?: boolean } = {}): FakeOwner {
  const told: string[] = []
  const said = new Set<string>()
  const reachable = o.reachable ?? true
  const tell = async (text: string) => {
    if (!reachable || !text) return false
    told.push(text)
    return true
  }
  return {
    told,
    tell,
    reachable: () => reachable,
    async alert(text, { dedupKey, cooldownMs }) {
      if (cooldownMs !== 0 && said.has(dedupKey)) return false
      said.add(dedupKey)
      return tell(text)
    },
  }
}
