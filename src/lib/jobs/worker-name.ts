// The name a new worker is offered: the computer's own tailnet name, so the same machine is
// called the same thing everywhere. Only the owner's own computers (not tagged, same user),
// never the one asking, and never one that is already a worker.

import { hostLabel, sameOwner, type TailnetNode } from '../access/host-credential.ts'

export function suggestWorkerNames(
  st: { self: TailnetNode; peers: TailnetNode[] } | null,
  enrolled: readonly { nodeId: string; name: string }[],
): string[] {
  if (!st || st.self.tagged) return []
  const nodes = new Set(enrolled.map(w => w.nodeId))
  const names = new Set(enrolled.map(w => w.name))
  const out = st.peers
    .filter(p => p.nodeId !== st.self.nodeId && sameOwner(p, st.self) && !nodes.has(p.nodeId) && hostLabel(p.name) && !names.has(p.name))
    .map(p => p.name)
  return [...new Set(out)].sort()
}
