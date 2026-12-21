// `bun run media` (tools/media) makes the pictures in docs/media. Every file there belongs to exactly
// one scene, or is listed in SKIPPED with the reason it is not made there, so a picture added
// without a way to make it again fails here. This reads only the list and compares made-up
// pixels: no browser, no dashboard, no webp tools.
import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { compareRgba, MAX_CHANGED_PIXELS, type Rgba } from '../tools/media/lib/compare.ts'
import { SKIPPED, scenes } from '../tools/media/scenes.ts'
import { STAGES } from '../tools/media/stages.ts'

const MEDIA = join(import.meta.dir, '..', 'docs', 'media')
const PICTURE = /\.(webp|png|jpe?g|gif)$/i

describe('bun run media: the scenes', () => {
  test('every picture in docs/media has a scene, or a reason in SKIPPED', () => {
    const files = readdirSync(MEDIA).filter(f => PICTURE.test(f)).sort()
    const covered = new Set([...scenes.map(s => s.file), ...Object.keys(SKIPPED)])
    expect(files.filter(f => !covered.has(f))).toEqual([])
  })

  test('every scene and every skip names a file that is there', () => {
    const files = new Set(readdirSync(MEDIA))
    // These scenes were requested without generating screenshots.
    const pending = new Set(['clone-row-states-desktop.webp', 'home-clone-waiting-desktop.webp', 'clone-waiting-chat-phone.webp', 'chat-html-card-phone.webp', 'chat-html-viewer-phone.webp', 'clone-thread-sides-phone.webp', 'clone-thread-sides-desktop.webp', 'clone-terminal-phone.webp', 'clone-terminal-desktop.webp', 'clone-terminal-worker-phone.webp', 'clone-terminal-worker-desktop.webp', 'clone-stale-phone.webp', 'bot-rules-phone.webp', 'bot-rules-desktop.webp', 'machines-no-dashboard-phone.webp', 'sidebar-jobs-phone.webp', 'job-detail-files-phone.webp', 'job-detail-files-desktop.webp', 'light-home-desktop.webp', 'light-home-phone.webp', 'light-board-phone.webp', 'light-board-desktop.webp', 'tasks-learning-phone.webp', 'tasks-learning-desktop.webp', 'machines-worker-request-phone.webp', 'machines-worker-request-desktop.webp', 'rewrite-revision-phone.webp', 'rewrite-revision-desktop.webp', 'rewrite-change-box-phone.webp', 'rewrite-change-box-desktop.webp', 'chat-why-phone.webp', 'chat-why-desktop.webp', 'exposure-phone.webp', 'chat-turn-stopped-elsewhere-phone.webp', 'chat-turn-lost-phone.webp', 'chat-turn-open-idle-phone.webp', 'note-picker-off-phone.webp', 'note-picker-on-phone.webp', 'note-picker-restart-phone.webp', 'note-picker-unavailable-phone.webp'])
    expect(scenes.map(s => s.file).filter(f => !files.has(f) && !pending.has(f))).toEqual([])
    expect(Object.keys(SKIPPED).filter(f => !files.has(f))).toEqual([])
  })

  test('one scene per file: names and files are unique, and no file is both made and skipped', () => {
    const names = scenes.map(s => s.name)
    const files = scenes.map(s => s.file)
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([])
    expect(files.filter((f, i) => files.indexOf(f) !== i)).toEqual([])
    expect(files.filter(f => f in SKIPPED)).toEqual([])
  })

  test('every scene runs on a stage that exists, and no scene has another stage\'s name', () => {
    expect(scenes.filter(s => !(s.stage in STAGES)).map(s => s.name)).toEqual([])
    // A name a scene could be picked by: a stage and a scene of another stage must not collide.
    const stageNames = new Set(Object.keys(STAGES))
    expect(scenes.filter(s => stageNames.has(s.name) && s.stage !== s.name).map(s => s.name)).toEqual([])
  })
})

/** A made-up picture: `w` x `h`, every pixel `rgba`, then `paint` on top. */
function picture(w: number, h: number, rgba: [number, number, number, number], paint?: (x: number, y: number) => [number, number, number, number] | null): Rgba {
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint?.(x, y) ?? rgba, (y * w + x) * 4)
  return { width: w, height: h, data }
}

describe('bun run media: is it the same picture', () => {
  const grey: [number, number, number, number] = [40, 40, 40, 255]

  test('the same pixels are the same picture', () => {
    expect(compareRgba(picture(100, 100, grey), picture(100, 100, grey))).toEqual({ same: true, changed: 0, differ: 0 })
  })

  test('a colour too faint to see is the same picture', () => {
    // One step in each channel: under the threshold, so not a differing pixel at all.
    expect(compareRgba(picture(100, 100, grey), picture(100, 100, [41, 41, 41, 255])).same).toBe(true)
  })

  test('a few differing pixels, within the ceiling, are the same picture', () => {
    const few = picture(1000, 100, grey, (x, y) => (y === 50 && x < MAX_CHANGED_PIXELS ? [255, 255, 255, 255] : null))
    const v = compareRgba(picture(1000, 100, grey), few)
    expect(v.changed).toBe(MAX_CHANGED_PIXELS)
    expect(v.same).toBe(true)
  })

  test('one pixel over the ceiling is a different picture', () => {
    const over = picture(1000, 100, grey, (x, y) => (y === 50 && x <= MAX_CHANGED_PIXELS ? [255, 255, 255, 255] : null))
    const v = compareRgba(picture(1000, 100, grey), over)
    expect(v.changed).toBe(MAX_CHANGED_PIXELS + 1)
    expect(v.same).toBe(false)
  })

  test('a small real text change in a big picture is a change; anti-aliasing noise is not', () => {
    // A 2560 x 1600 page with a word on it: 60 x 8 px of ink. The new word is 5 px wider: 40 pixels
    // (a few dozen), 0.001% of the page, which the old rule (99.9% of the pixels must match) called
    // the same picture.
    const W = 2560, H = 1600
    const word = (w: number) => (x: number, y: number): [number, number, number, number] | null => (y >= 100 && y < 108 && x >= 40 && x < 40 + w ? [230, 230, 230, 255] : null)
    const before = picture(W, H, grey, word(60))
    const edited = compareRgba(before, picture(W, H, grey, word(65)))
    expect(edited.changed).toBe(40)
    expect(edited.changed).toBeGreaterThan(MAX_CHANGED_PIXELS)
    expect(edited.same).toBe(false)
    // Anti-aliasing noise: the same word with its edge pixels a shade off, as two renders of one
    // page give. Under the colour threshold a pixel does not count at all, and pixelmatch skips
    // anti-aliased edges, so the picture is the same.
    const noisy = compareRgba(before, picture(W, H, grey, (x, y) => (y === 104 && x >= 40 && x < 100 && x % 3 === 0 ? [232, 232, 232, 255] : word(60)(x, y))))
    expect(noisy.changed).toBe(0)
    expect(noisy.same).toBe(true)
  })

  test('a changed block is a different picture, and says how much changed', () => {
    const block = picture(100, 100, grey, (x, y) => (x < 10 && y < 10 ? [255, 120, 0, 255] : null))
    const v = compareRgba(picture(100, 100, grey), block)
    expect(v.same).toBe(false)
    expect(v.differ).toBeCloseTo(0.01, 3)
  })

  test('a different size is a different picture', () => {
    expect(compareRgba(picture(100, 100, grey), picture(100, 101, grey))).toEqual({ same: false, changed: 100 * 101, differ: 1 })
  })
})
