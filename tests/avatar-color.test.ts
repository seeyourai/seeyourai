// A bot's colour from its name (src/ui/avatar/avatar-color.ts), and the colour math under it
// (packages/buddy-sdk/src/color.ts): the same name always gives the same colour, names spread
// round the whole wheel, and the default avatar stays readable in every colour.

import { describe, expect, test } from 'bun:test'
import { avatarColors, avatarHue, EYEBOT_ACCENTS } from '../src/ui/avatar/avatar-color.ts'
import { GREY_CHROMA, hexToRgb, rgbToHex, toOklch, turnHue, turnHueHex, type Rgb } from '../packages/buddy-sdk/src/color.ts'
import { EYEBOT_ACCENTS as MODEL_ACCENTS } from '../examples/buddies/eyebot/make.ts'

/** WCAG contrast of two colours. */
function contrast(a: string, b: string): number {
  const lum = (h: string) => { const [r, g, bl] = hexToRgb(h); return 0.2126 * r + 0.7152 * g + 0.0722 * bl }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}
/** Degrees between two hues, the short way round. */
const apart = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d) }

describe('avatarHue', () => {
  test('the same name, the same hue, from 0 up to 360', () => {
    for (const n of ['alphabot', 'betabot', 'gammabot', 'a', '', 'x'.repeat(300), 'bøt-ünïcode']) {
      const h = avatarHue(n)
      expect(h).toBe(avatarHue(n))
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThan(360)
    }
  })

  test('a bot on another host is the same bot: the same colour', () => {
    expect(avatarHue('alphabot@linuxbox')).toBe(avatarHue('alphabot'))
  })

  test('names spread round the whole wheel, and near names land far apart', () => {
    const buckets = new Array(12).fill(0)
    for (let i = 0; i < 1200; i++) buckets[Math.floor(avatarHue(`bot${i}`) / 30)]++
    for (const n of buckets) { expect(n).toBeGreaterThan(60); expect(n).toBeLessThan(140) }
    // One letter apart is not one shade apart.
    const near = ['alphabot', 'alphabot2', 'alphabots', 'Alphabot']
    for (const a of near) for (const b of near) if (a !== b) expect(apart(avatarHue(a), avatarHue(b))).toBeGreaterThan(15)
  })

  test('the example bots can be told apart', () => {
    const hues = ['alphabot', 'betabot', 'gammabot'].map(avatarHue)
    for (let i = 0; i < hues.length; i++) for (let j = i + 1; j < hues.length; j++) expect(apart(hues[i]!, hues[j]!)).toBeGreaterThan(60)
  })
})

describe('avatarColors', () => {
  test("Eye-bot's accents are the model's own", () => {
    expect([...EYEBOT_ACCENTS]).toEqual([...MODEL_ACCENTS])
  })

  test("the accents turned to the bot's hue, at the model's lightness", () => {
    const orange = toOklch(hexToRgb(EYEBOT_ACCENTS[0]))
    for (const n of ['alphabot', 'betabot', 'gammabot', 'deltabot']) {
      const c = avatarColors(n)
      const from = toOklch(hexToRgb(c.from))
      expect(apart(from.h, c.hue)).toBeLessThan(2)
      expect(Math.abs(from.l - orange.l)).toBeLessThan(0.01)
      expect(c.from).toBe(turnHueHex(EYEBOT_ACCENTS[0], c.hueShift))
      expect(c.to).toBe(turnHueHex(EYEBOT_ACCENTS[1], c.hueShift))
    }
  })

  test('the name on the shirt and the eye on its screen stay readable in every colour, yellow and blue included', () => {
    const SHIRT = '#17171c', SCREEN = '#141833'
    for (let shift = 0; shift < 360; shift += 5) {
      for (const accent of EYEBOT_ACCENTS) {
        const c = turnHueHex(accent, shift)
        expect([shift, accent, contrast(c, SHIRT) >= 4.5]).toEqual([shift, accent, true])
        expect([shift, accent, contrast(c, SCREEN) >= 4.5]).toEqual([shift, accent, true])
      }
    }
    // The two named ones: a yellow and a blue-purple.
    const yellow = turnHueHex(EYEBOT_ACCENTS[0], 100 - toOklch(hexToRgb(EYEBOT_ACCENTS[0])).h)
    const blue = turnHueHex(EYEBOT_ACCENTS[0], 280 - toOklch(hexToRgb(EYEBOT_ACCENTS[0])).h)
    expect(toOklch(hexToRgb(yellow)).h).toBeCloseTo(100, 0)
    expect(toOklch(hexToRgb(blue)).h).toBeCloseTo(280, 0)
    for (const c of [yellow, blue]) expect(contrast(c, SHIRT)).toBeGreaterThan(5)
  })
})

describe('turnHue', () => {
  const inRange = (c: Rgb) => c.every(v => v >= 0 && v <= 1)

  test('keeps lightness, lands on the hue asked for, and stays a real colour', () => {
    for (const hex of ['#f97316', '#ec4899', '#f472b6', '#ffd6a8', '#22c55e']) {
      const o = toOklch(hexToRgb(hex))
      for (let d = 0; d < 360; d += 15) {
        const t = turnHue(hexToRgb(hex), d)
        const ot = toOklch(t)
        expect(inRange(t)).toBe(true)
        expect(Math.abs(ot.l - o.l)).toBeLessThan(0.005)
        if (d) expect(apart(ot.h, o.h + d)).toBeLessThan(1)
      }
    }
  })

  test('greys are left alone: white, black, the dark screen and the shirt', () => {
    for (const hex of ['#ffffff', '#000000', '#f4f1f6', '#141833', '#0d1024', '#17171c', '#808080']) {
      expect(toOklch(hexToRgb(hex)).c).toBeLessThan(GREY_CHROMA)
      for (const d of [37, 120, 250]) expect(rgbToHex(turnHue(hexToRgb(hex), d))).toBe(hex)
    }
  })

  test('no turn is no change; a whole turn is none either', () => {
    for (const d of [0, 360, -720]) expect(turnHueHex('#f97316', d)).toBe('#f97316')
    expect(turnHueHex('#f97316', -90)).toBe(turnHueHex('#f97316', 270))
  })

  test('hex in and out', () => {
    for (const hex of ['#f97316', '#000000', '#ffffff', '#123456']) expect(rgbToHex(hexToRgb(hex))).toBe(hex)
    expect(rgbToHex(hexToRgb('#fff'))).toBe('#ffffff')
    expect(() => hexToRgb('orange')).toThrow()
  })
})
