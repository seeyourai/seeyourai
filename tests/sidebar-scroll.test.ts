// The bot list (shadcn sidebar) and the phone's sheet around it scroll up and down only: an iPhone let the
// list drag sideways and stay there when its scroll box was `overflow: auto` on both axes.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/ui/components/ui/sidebar.tsx', import.meta.url), 'utf8')
const classesOf = (marker: string) => src.split('\n').find(l => l.includes(marker)) ?? ''

test('the list scrolls vertically only and does not chain', () => {
  const l = classesOf('no-scrollbar flex min-h-0')
  for (const c of ['overflow-x-hidden', 'overflow-y-auto', 'touch-pan-y', 'overscroll-contain', 'min-w-0']) expect(l).toContain(c)
  expect(l).not.toMatch(/\boverflow-auto\b/)
})

test('the phone sheet clips sideways too', () => {
  expect(classesOf('bg-sidebar p-0 text-sidebar-foreground')).toContain('overflow-x-hidden')
  expect(src).toContain('flex h-full w-full min-w-0 flex-col overflow-x-hidden')
})
