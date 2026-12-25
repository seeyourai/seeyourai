// The bots, as the bot list and Home read them: one set of polls (shared-poll.ts), however many parts of
// the page ask. GET /api/bots and each local bot's verdict every 15 s, the computers, the work on the
// boards and the cards waiting on you every 30 s: exactly what Home read before the list existed.
// What a row says and the order is bot-list.ts.

import { useEffect, useSyncExternalStore } from 'react'
import { api, type BotBrief, type BotList } from './api.ts'
import { shownNames } from './computer-merge.ts'
import { cloudLabelsKey, onCloudLabels, setComputerNames } from '../lib/core/local-worker.ts'
import { computerGroups, leadFirst, needYouCount, rowFacts, type RowFacts } from './bot-list.ts'
import { withRemembered, type HomeGroup } from './home-list.ts'
import { pollStore, useSharedPoll, type PollStore } from './shared-poll.ts'

export const BOTS_MS = 15_000
export const SLOW_MS = 30_000

/** The shared reads, each under its one key. */
export const useBots = () => useSharedPoll('bots', api.bots, BOTS_MS)
export const usePeers = () => useSharedPoll('peers', api.peers, SLOW_MS)
export const useWorkers = () => useSharedPoll('workers', api.workers, SLOW_MS)
export const useComputerNames = () => useSharedPoll('computer-names', api.computerNames, SLOW_MS)
export const useBoardWork = () => useSharedPoll('board-work', api.boardWork, SLOW_MS)
export const useBoardWaiting = () => useSharedPoll('board-waiting', api.boardWaiting, SLOW_MS)

/** Fetch `/api/bots` now and update the shared `bots` entry so every view (sidebar, nudge, Home) updates at once. */
export async function refreshBots(store: PollStore = pollStore, fetchBots: () => Promise<BotList> = api.bots): Promise<BotList> {
  const list = await fetchBots()
  store.prime('bots', list)
  return list
}

export function useBotList() {
  const list = useBots()
  const peers = usePeers()
  // Which computer is which, and what each is called. Refused to a visitor: then each goes by its own name, apart.
  const workers = useWorkers()
  const given = useComputerNames()
  const workerList = workers.data?.workers ?? []
  const names = JSON.stringify(shownNames(peers.data?.peers ?? [], workerList, given.data?.names))
  useEffect(() => { if (peers.data) setComputerNames(JSON.parse(names)) }, [names, peers.data])
  useSyncExternalStore(onCloudLabels, cloudLabelsKey, cloudLabelsKey)
  const local = (list.data?.bots ?? []).filter(b => !b.remote).map(b => b.bot)
  // Each bot's own verdict, the one its page shows: what the dots and "needs you" say.
  const states = useSharedPoll(`states:${local.join(',')}`, () => api.botStates(local), BOTS_MS)
  const work = useBoardWork()
  const waiting = useBoardWaiting()

  const stateOf = new Map((states.data ?? []).map(s => [s.bot, s]))
  const workAll = work.data ? [...work.data.bots, ...(work.data.remote ?? [])] : null
  const facts = new Map<string, RowFacts>()
  const factsOf = (b: BotBrief): RowFacts => {
    let f = facts.get(b.bot)
    if (!f) { f = rowFacts(b, stateOf.get(b.bot), workAll, waiting.data?.waiting); facts.set(b.bot, f) }
    return f
  }
  // A computer seen before and not answering stays listed, offline, with its last-known bots.
  const listed = list.data
    ? withRemembered(list.data, peers.data?.peers, (host, bot, seenAt): BotBrief =>
      ({ bot: `${bot}@${host}`, running: false, channels: [], remote: { host, bot, reachable: false, source: 'last-known', seenAt } }))
    : null
  // By computer (bot-list.ts computerGroups): the list down the left draws these as they are; Home puts the lead first in its own.
  const computers: HomeGroup<BotBrief>[] = listed ? computerGroups(listed, peers.data?.peers, factsOf, workerList) : []
  const groups = computers.map(g => ({ ...g, bots: leadFirst(g.bots) }))
  const needCount = needYouCount(groups.flatMap(g => g.bots.map(factsOf)))
  return { list, peers, states, work, waiting, stateOf, groups, computers, factsOf, needCount }
}
