// The viewer's back-button rules (useCloseOnBack.ts), driven over a small fake History: no browser.

import { describe, expect, test } from 'bun:test'
import { layerMarked, popLayer, pushLayer } from '../src/ui/close-on-back.ts'

/** A fake History: a stack of states; back() only moves the index (the popstate is the caller's). */
function fakeHistory() {
  const stack: unknown[] = [null]
  let i = 0
  let backs = 0
  return {
    get state() { return stack[i] },
    pushState(s: unknown) { stack.length = i + 1; stack.push(s); i++ },
    back() { backs++; i-- },
    get length() { return stack.length },
    get index() { return i },
    get backs() { return backs },
  }
}

describe('useCloseOnBack rules', () => {
  test('open pushes exactly one marked entry', () => {
    const h = fakeHistory()
    expect(pushLayer(h, '/chat')).toBe(true)
    expect(h.length).toBe(2)
    expect(layerMarked(h)).toBe(true)
  })
  test('opening again while open adds nothing', () => {
    const h = fakeHistory()
    pushLayer(h, '/chat')
    expect(pushLayer(h, '/chat')).toBe(false)
    expect(h.length).toBe(2)
  })
  test('an existing state is kept on the entry', () => {
    const h = fakeHistory()
    h.pushState({ termFull: true })
    pushLayer(h, '/chat')
    expect(h.state).toEqual({ termFull: true, layerOpen: true })
  })
  test('closing by button pops the entry once; a second close does not go back again', () => {
    const h = fakeHistory()
    pushLayer(h, '/chat')
    expect(popLayer(h)).toBe(true)
    expect(popLayer(h)).toBe(false)
    expect(h.backs).toBe(1)
    expect(h.index).toBe(0)
  })
  test('after the browser Back took the entry, closing does not go back further', () => {
    const h = fakeHistory()
    h.pushState({ page: 'a' })
    pushLayer(h, '/chat')
    h.back() // the user's Back: the entry is gone, the page stays
    expect(layerMarked(h)).toBe(false)
    expect(popLayer(h)).toBe(false)
    expect(h.backs).toBe(1)
    expect(h.state).toEqual({ page: 'a' })
  })
})
