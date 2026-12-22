// Words typed and not saved yet are not left behind without asking. A screen that holds some says so (useUnsavedWords);
// while one does, going to another address in the dashboard (navigate, Back, Forward) waits for an answer
// (components/LeaveAsk.tsx), and closing or reloading the tab gets the browser's own question.

import { useEffect, useSyncExternalStore } from 'react'

const holders = new Set<symbol>()
/** The history entry the words are on. */
let here = { url: '', state: null as unknown }
/** Where someone wanted to go, while they are asked. */
let asked: (() => void) | null = null
const watchers = new Set<() => void>()

const tell = (): void => { for (const w of watchers) w() }
const ask = (go: (() => void) | null): void => { asked = go; tell() }
const address = (): string => location.pathname + location.search

const onUnload = (e: BeforeUnloadEvent): void => { e.preventDefault(); e.returnValue = '' }
/**
 * Back or Forward has happened by the time it is heard: the page goes on again as it was, before anything else reads the address.
 * So it listens from the start: listeners run in the order they were added, and the router's (hooks.ts) redraws the page at once.
 */
export const onPop = (e: Event): void => {
  if (holders.size === 0 || address() === here.url) return
  e.stopImmediatePropagation()
  history.pushState(here.state, '', here.url)
  // One step back from the entry just added is where they were going.
  ask(() => history.back())
}

if (typeof addEventListener === 'function') addEventListener('popstate', onPop)

const listen = (on: boolean): void => (on ? addEventListener : removeEventListener)('beforeunload', onUnload)

/** There are unsaved words on this page, until the returned call. */
export function holdWords(): () => void {
  const me = Symbol()
  if (holders.size === 0) { here = { url: address(), state: history.state }; listen(true) }
  holders.add(me)
  return () => { if (holders.delete(me) && holders.size === 0) listen(false) }
}

export const unsavedWords = (): boolean => holders.size > 0

/** Whether `go`, which leads to `url`, may run now. False: the person is asked first, and it runs if they leave. */
export function mayLeave(url: string, go: () => void): boolean {
  if (holders.size === 0 || url.split('#')[0] === here.url) return true
  ask(go)
  return false
}

/** The answer. Leaving lets the words go, so nothing is asked a second time on the way. */
export function answerLeave(leave: boolean): void {
  const go = asked
  ask(null)
  if (!leave || !go) return
  holders.clear()
  listen(false)
  go()
}

export function useUnsavedWords(unsaved: boolean): void {
  useEffect(() => (unsaved ? holdWords() : undefined), [unsaved])
}

const watch = (on: () => void): (() => void) => { watchers.add(on); return () => { watchers.delete(on) } }
export const useLeaveAsked = (): boolean => useSyncExternalStore(watch, () => asked !== null, () => false)
