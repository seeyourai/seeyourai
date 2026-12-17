// The brand pack: See Your AI by default, another pack (invented fixture) when SEEYOURAI_BRAND names one.
import { afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'


import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { staticRoutes, buildManifest } from '../src/commands/static-routes.ts'
import { loginPage } from '../src/commands/login-page.ts'
import { brandCss, brandSync, defaultBrand, getBrand, parseBrand } from '../src/lib/core/brand.ts'
import { DEFAULT_UI_BRAND, isShortBrandName, parseBrandMeta } from '../src/ui/brand.ts'
import { BRAND_META } from '../src/lib/core/brand-meta.ts'

const PACK = join(import.meta.dir, 'fixtures', 'brand', 'examplebrand')
const prev = process.env.SEEYOURAI_BRAND
afterEach(() => { if (prev === undefined) delete process.env.SEEYOURAI_BRAND; else process.env.SEEYOURAI_BRAND = prev })

async function page(path: string): Promise<{ html: string; res: Response }> {
  const url = new URL(`http://demo-host.example.test${path}`)
  const res = (await staticRoutes(new Request(url.href), url, {}, { hasSession: async () => false }))!
  return { html: await res.clone().text(), res }
}

describe('default pack', () => {
  test('the built-in pack is See Your AI and the fallback matches its files', async () => {
    delete process.env.SEEYOURAI_BRAND
    const b = await getBrand()
    expect(b.name).toBe('See Your AI')
    expect(b.command).toBe('seeyourai')
    const { iconSvg, ...rest } = b
    const { iconSvg: _i, ...fb } = brandSync()
    expect(rest).toEqual(fb)
    expect(iconSvg).toContain('linearGradient')
  })
  test('the page, favicon and manifest say See Your AI, with no colour override', async () => {
    delete process.env.SEEYOURAI_BRAND
    const { html } = await page('/')
    expect(html).toContain('<title>See Your AI</title>')
    expect(html).toContain('<link rel="icon" href="/icon.svg">')
    expect(html).not.toContain(':root,.dark{--accent-from')
    expect(JSON.parse(buildManifest([], 'demo-host')).name).toBe('See Your AI · demo-host')
    expect(await (await page('/icon.svg')).html).toContain('#F97316')
    expect(loginPage()).toContain('<title>See Your AI — sign in</title>')
    const def = await defaultBrand()
    expect(loginPage({ brand: def })).toBe(loginPage())
    expect(loginPage()).toContain('<ellipse')
  })
  test('the browser side falls back to See Your AI', () => {
    expect(parseBrandMeta(null)).toEqual(DEFAULT_UI_BRAND)
    expect(parseBrandMeta('not json')).toEqual(DEFAULT_UI_BRAND)
  })
})

describe('icon-small.svg', () => {
  const SMALL = join(import.meta.dir, 'fixtures', 'brand', 'smallbrand')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'
  test('parse: kept when it holds an <svg, empty when missing or not an svg', () => {
    expect(parseBrand('{}', svg, null, '<svg></svg>').iconSmallSvg).toBe('<svg></svg>')
    expect(parseBrand('{}', svg).iconSmallSvg).toBe('')
    expect(parseBrand('{}', svg, null, 'not an image').iconSmallSvg).toBe('')
  })
  test('a pack with one: the tab icon and /icon-small.svg use it, the full icon stays at /icon.svg', async () => {
    process.env.SEEYOURAI_BRAND = SMALL
    const { html } = await page('/')
    expect(html).toContain('<link rel="icon" href="/icon-small.svg">')
    expect(html).toContain('<link rel="apple-touch-icon" href="/icon.svg">')
    const small = await page('/icon-small.svg')
    expect(small.res.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8')
    expect(small.html).toContain('#0d9488')
    expect((await page('/icon.svg')).html).not.toContain('#0d9488')
    const m = JSON.parse(buildManifest([], 'demo-host', await getBrand()))
    expect(m.icons.map((i: { src: string }) => i.src)).toEqual(['/icon.svg', '/icon-small.svg'])
  })
  test('a pack without one: /icon-small.svg is the full icon, the tab icon and manifest are as before', async () => {
    process.env.SEEYOURAI_BRAND = PACK
    const { html } = await page('/')
    expect(html).toContain('<link rel="icon" href="/icon.svg">')
    expect((await page('/icon-small.svg')).html).toBe((await page('/icon.svg')).html)
    expect(JSON.parse(buildManifest([], 'demo-host', await getBrand())).icons).toHaveLength(1)
  })
})

describe('examplebrand pack', () => {
  test('title, favicon, icon, manifest, colours and the browser meta come from it', async () => {
    process.env.SEEYOURAI_BRAND = PACK
    const { html } = await page('/')
    expect(html).toContain('<title>Example Brand</title>')
    expect(html).toContain('<link rel="icon" href="/icon.svg">')
    expect(html).toContain(':root,.dark{--accent-from:#2563eb')
    const meta = html.match(new RegExp(`<meta name="${BRAND_META}" content="([^"]*)"`))![1]!.replace(/&#34;/g, '"')
    expect(parseBrandMeta(meta).name).toBe('Example Brand')
    expect((await page('/icon.svg')).html).toContain('#2563eb')
    const m = JSON.parse(buildManifest([], 'demo-host', await getBrand()))
    expect(m.name).toBe('Example Brand · demo-host')
    expect(m.short_name).toBe('demo-host · Example')
    expect(loginPage({ brandName: 'Example Brand' })).toContain('<title>Example Brand — sign in</title>')
  })
  test('the sign-in page shows the pack icon and accent, not the built-in eye', async () => {
    const demo = parseBrand('{"id":"demo","name":"Demo Brand","accent":{"from":"#112233","to":"#445566"}}', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>', await defaultBrand())
    const html = loginPage({ brand: demo })
    expect(html).toContain('<title>Demo Brand — sign in</title>')
    expect(html).toContain('<img class="mark" src="/icon.svg"')
    expect(html).not.toContain('<ellipse')
    expect(html).toContain('#112233')
    expect(html).not.toContain('<rect width="1"')
  })
  test('help leads with the brand name and the command', () => {
    const out = execFileSync('bun', ['src/cli.ts', '--help'], { cwd: join(import.meta.dir, '..'), env: { ...process.env, SEEYOURAI_BRAND: PACK }, encoding: 'utf8' })
    expect(out.split('\n')[0]).toStartWith('Example Brand (seeyourai) — manage')
    expect(brandSync({ SEEYOURAI_BRAND: PACK }).command).toBe('examplebrand')
  })
  test('a missing or broken pack is the built-in one; colours and commands are validated', async () => {
    expect((await getBrand({ SEEYOURAI_BRAND: '/nonexistent/pack' })).name).toBe('See Your AI')
    const b = parseBrand('{"name":"X","command":"bad name!","accent":{"from":"red"}}', '', await defaultBrand())
    expect(b.command).toBe('seeyourai')
    expect(b.accent.from).toBe('#f97316')
    expect(brandCss(await defaultBrand(), await defaultBrand())).toBe('')
  })
})


describe('sidebar brand size', () => {
  test('a short name (10 characters or fewer) is sized up; the default name is not', () => {
    expect(isShortBrandName('Helperbox')).toBe(true)
    expect(isShortBrandName('Helperbox1')).toBe(true)
    expect(isShortBrandName('Helperbox12')).toBe(false)
    expect(isShortBrandName(DEFAULT_UI_BRAND.name)).toBe(false)
  })
  test('the wordmark marks a short name, and its larger sizes are for the sidebar only', () => {
    const tsx = readFileSync(join(import.meta.dir, '..', 'src', 'ui', 'components', 'Wordmark.tsx'), 'utf8')
    expect(tsx).toContain("isShortBrandName(b.name) ? ' wordmark-short' : ''")
    const css = readFileSync(join(import.meta.dir, '..', 'src', 'ui', 'styles.css'), 'utf8')
    expect(css).toContain('.sidebar-wordmark.wordmark-short { gap: 11px; font-size: 21px; }')
    expect(css).toContain('.sidebar-wordmark.wordmark-short .name { font-weight: 700;')
    expect(css).toContain('.sidebar-wordmark.wordmark-short .mark { width: 30px; height: 30px;')
    expect(css).toContain('text-overflow: ellipsis')
    expect(css).not.toMatch(/(^|\n)\.wordmark-short/)
  })
})
