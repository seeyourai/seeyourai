// The running clones list (GET /api/instances), shared by the bot list down the left and the Unread page. A device whose
// level does not read it (lib/access/scope-policy, ui/may-call.ts) is not asked to: an empty list, read once, and no
// "Couldn't load clones, retrying" line that retries for ever.

import { api } from './api.ts'
import { useAccess } from './hooks.ts'
import { mayCall } from './may-call.ts'
import { useSharedPoll } from './shared-poll.ts'

type Clones = Awaited<ReturnType<typeof api.allInstances>>
const NONE = async (): Promise<Clones> => ({ isOwner: false, now: 0, instances: [] })

/** May this device read the clones list? */
export function useMayReadClones(): boolean {
  return mayCall(useAccess(), 'GET', '/api/instances')
}

export function useAllClones(everyMs = 5000) {
  const ok = useMayReadClones()
  return useSharedPoll<Clones>(ok ? 'clones' : 'clones-none', ok ? api.allInstances : NONE, ok ? everyMs : 0)
}
