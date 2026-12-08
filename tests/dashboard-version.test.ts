// The dashboard's version, shown at the foot of the menu and on the Appearance page (components/DashboardVersion.tsx).

import { describe, expect, test } from 'bun:test'

describe('dashboard version', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { VersionText, AboutRow, releaseUrl } = (await ui('components/DashboardVersion.tsx')) as {
    releaseUrl: (v: string) => string
    VersionText: (p: { version?: string | null }) => import('react').ReactElement | null
    AboutRow: (p: { version?: string | null }) => import('react').ReactElement
  }
  const { versionLabel } = (await ui('page-heal.ts')) as { versionLabel: (v: string) => string }

  test('versionLabel adds a v once', () => {
    expect(versionLabel('2026.12.26')).toBe('v2026.12.26')
    expect(versionLabel('v2026.12.26')).toBe('v2026.12.26')
  })
  test('the menu text shows the version', () => {
    expect(renderToStaticMarkup(createElement(VersionText, { version: '2026.12.26' }))).toMatch(/data-testid="menu-version".*<span>seeyourai v2026\.12\.26<\/span>/)
  })
  test('a release links to its tag page, in a new tab', () => {
    expect(releaseUrl('2026.12.30')).toBe('https://github.com/seeyourai/seeyourai/releases/tag/v2026.12.30')
    expect(releaseUrl('v2026.12.30')).toBe('https://github.com/seeyourai/seeyourai/releases/tag/v2026.12.30')
    const h = renderToStaticMarkup(createElement(VersionText, { version: '2026.12.30' }))
    expect(h).toContain('href="https://github.com/seeyourai/seeyourai/releases/tag/v2026.12.30"')
    expect(h).toContain('target="_blank"')
    expect(h).toContain('rel="noopener noreferrer"')
  })
  test('a dev or test build links to the releases list', () => {
    expect(releaseUrl('2026.12.30+pr12')).toBe('https://github.com/seeyourai/seeyourai/releases')
    expect(releaseUrl('dev')).toBe('https://github.com/seeyourai/seeyourai/releases')
  })
  test('the menu text shows nothing while the version is unknown', () => {
    expect(renderToStaticMarkup(createElement(VersionText, {}))).toBe('')
  })
  test('the About row names the version', () => {
    const h = renderToStaticMarkup(createElement(AboutRow, { version: '2026.12.26' }))
    expect(h).toContain('>About<')
    expect(h).toMatch(/data-testid="about-version"[^>]*>v2026\.12\.26</)
  })
})
