// The product's name on screen comes from the brand pack (src/lib/core/brand.ts), not from words
// typed in a string. Two checks: (1) no file in src/ has the name inside a string except the files
// listed here, each with its reason; (2) with another pack (a temp folder, invented name), real
// texts of a page, a notification and a CLI message say the other name.

import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { loginPage } from '../src/access/login-page.ts'
import { deviceRequestMail } from '../src/access/device-notifier.ts'
import { brandName } from '../src/lib/core/brand.ts'
import { notInstalledMessage, PRODUCT } from '../src/lib/core/product.ts'
import { DEFAULT_BRAND_FIELDS } from '../src/lib/core/brand-default.ts'
import { HARNESS_PREFIX } from '../src/lib/core/harness-line.ts'
import { scopeSection } from '../src/new-agent/templates.ts'
import { micNotice } from '../src/ui/app-call.ts'
import { swSource } from '../src/commands/static-routes.ts'

const ROOT = resolve(import.meta.dir, '..')
const NAME = 'See Your AI'

/** The only files with the name inside a string, and why. */
const ALLOWED: Record<string, string> = {
  'src/lib/core/brand-default.ts': 'the built-in pack\'s name fields, the one copy brand.ts and the page fall back to (checked against brand.json in brand.test.ts)',
  'src/lib/core/harness-line.ts': 'the "[See Your AI] " marker of a harness line in a saved chat: a stored, matched format that must not change with the brand',
}

/** True when the line is only a comment (the name there is not shown to anyone). */
const comment = (l: string): boolean => /^\s*(\/\/|\/\*|\*|<!--)/.test(l)

describe('no name typed in a string', () => {
  test('only the listed files have it, outside comments', () => {
    const found = new Set<string>()
    for (const f of new Bun.Glob('src/**/*.{ts,tsx,js,css}').scanSync(ROOT)) {
      if (readFileSync(join(ROOT, f), 'utf8').split('\n').some(l => l.includes(NAME) && !comment(l))) found.add(f)
    }
    expect([...found].sort()).toEqual(Object.keys(ALLOWED).sort())
  })
})

describe('another brand pack', () => {
  const saved = process.env.SEEYOURAI_BRAND
  afterEach(() => { if (saved === undefined) delete process.env.SEEYOURAI_BRAND; else process.env.SEEYOURAI_BRAND = saved })
  const useDemo = (): void => {
    const dir = mkdtempSync('/tmp/sya-brand-words-')
    writeFileSync(join(dir, 'brand.json'), JSON.stringify({ id: 'demo', name: 'Demo Helper' }))
    process.env.SEEYOURAI_BRAND = dir
  }

  test('today\'s pack: the texts are the old ones', () => {
    delete process.env.SEEYOURAI_BRAND
    expect(PRODUCT.name).toBe(NAME)
    expect(DEFAULT_BRAND_FIELDS.name).toBe(NAME)
    expect(HARNESS_PREFIX).toBe('[See Your AI] ')
    expect(notInstalledMessage()).toBe("See Your AI isn't installed on this computer. Install it from https://seeyour.ai, then try again.")
    expect(loginPage()).toContain('the computer that runs See Your AI, run')
    expect(scopeSection(brandName())).toContain("Prefer See Your AI's built-in scheduler")
  })

  test('a page, a notification and a CLI text say the new name', () => {
    useDemo()
    const page = loginPage()
    expect(page).toContain('On the machine that runs Demo Helper, open a terminal')
    expect(page).not.toContain(NAME)
    const mail = deviceRequestMail({ id: 'r1', code: '123456', ip: '1.2.3.4', device: 'phone', name: 'x', expiresAt: 0 } as any, 4300).body
    expect(mail).toContain('sign in to the Demo Helper dashboard on this computer.')
    expect(mail).not.toContain(NAME)
    expect(notInstalledMessage()).toBe("Demo Helper isn't installed on this computer. Install it from https://seeyour.ai, then try again.")
    expect(scopeSection(brandName())).toContain("Prefer Demo Helper's built-in scheduler")
  })

  test('the service worker gets the name put in', () => {
    expect(swSource('a "__BRAND_NAME__" b', 'Demo "H"')).toBe('a "Demo \\"H\\"" b')
    expect(micNotice()).toContain('Apps, ')
  })
})
