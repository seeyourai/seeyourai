// The Android app's version from the release it ships in (src/lib/core/android-version.ts): one
// table that pins the scheme, the order it must keep, and the script the release workflow and
// local Gradle builds call, which must say exactly what the function says.

import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { androidGradleProps, androidVersionCode } from '../src/lib/core/android-version.ts'
import { compareVersions } from '../src/lib/core/release-version.ts'

// The examples every implementation must agree on. A change here is a change to what phones install.
const TABLE: [string, number | null][] = [
  ['2026.12.1', 26120199],
  ['2026.12.17', 26121799],
  ['2026.12.18-beta.1', 26121801],
  ['2026.12.18-beta.2', 26121802],
  ['2026.12.18', 26121899],
  ['2026.1.1', 26010199],
  ['2026.12.99', 26129999],
  // After 2026.12.99: the roomier scheme (December 2026 went past 99 releases).
  ['2026.12.100', 261210099],
  ['2026.12.101-beta.3', 261210103],
  ['2026.12.999', 261299999],
  ['2027.1.1', 270100199],
  ['2027.1.1-beta.98', 270100198],
  ['2099.12.99', 991209999],
  // No room in the scheme: no versionCode rather than one that sorts wrong.
  ['2026.12.1000', null],
  ['2026.12.2-beta.99', null],
  // Not releases.
  ['2026.12.1-dev+abc1234', null],
  ['0.4.0', null],
  ['v2026.12.1', null],
  ['2026.13.1', null],
  ['', null],
]

describe('androidVersionCode', () => {
  test('the table', () => {
    for (const [version, code] of TABLE) expect([version, androidVersionCode(version)]).toEqual([version, code])
  })

  test('it grows with every release, betas included, and stays far under Android’s limit', () => {
    const versions = TABLE.filter(([, c]) => c !== null).map(([v]) => v)
    const byRelease = [...versions].sort(compareVersions)
    const byCode = [...versions].sort((a, b) => androidVersionCode(a)! - androidVersionCode(b)!)
    expect(byCode).toEqual(byRelease)
    // A beta: above the release before it, below its own.
    expect(androidVersionCode('2026.12.18-beta.1')!).toBeGreaterThan(androidVersionCode('2026.12.17')!)
    expect(androidVersionCode('2026.12.18-beta.98')!).toBeLessThan(androidVersionCode('2026.12.18')!)
    // The last release of a month below the first of the next.
    expect(androidVersionCode('2026.11.99')!).toBeLessThan(androidVersionCode('2026.12.1-beta.1')!)
    expect(androidVersionCode('2026.12.99')!).toBeLessThan(androidVersionCode('2027.1.1-beta.1')!)
    // Android refuses a versionCode over 2_100_000_000; Int's limit is 2_147_483_647.
    expect(androidVersionCode('2099.12.99')!).toBeLessThan(2_100_000_000)
    expect(androidVersionCode('2099.12.999-beta.98')!).toBeLessThan(2_100_000_000)
    // Across the switch: every new-scheme release sorts above every old one.
    expect(androidVersionCode('2026.12.100')!).toBeGreaterThan(androidVersionCode('2026.12.99')!)
    expect(androidVersionCode('2026.12.100-beta.1')!).toBeGreaterThan(androidVersionCode('2026.12.99')!)
    // Today's local builds (the Gradle default, 6) are far below every release.
    expect(androidVersionCode('2026.12.1')!).toBeGreaterThan(1_000_000)
  })

  test('the Gradle properties, and a refusal for a version with no code', () => {
    expect(androidGradleProps('2026.12.17')).toEqual(['-PappVersionName=2026.12.17', '-PappVersionCode=26121799'])
    expect(androidGradleProps('2026.12.18-beta.2')).toEqual(['-PappVersionName=2026.12.18-beta.2', '-PappVersionCode=26121802'])
    expect(() => androidGradleProps('2026.12.1000')).toThrow('not a release')
  })

  test('scripts/android-version.ts says what the function says (the release workflow uses it)', () => {
    const script = join(import.meta.dir, '..', 'scripts', 'android-version.ts')
    for (const [version, code] of TABLE) {
      if (!version || version.startsWith('v')) continue // the script takes the tag's v off
      const r = Bun.spawnSync([process.execPath, script, version], { stdout: 'pipe', stderr: 'pipe' })
      if (code === null) expect([version, r.exitCode]).toEqual([version, 1])
      else expect([version, r.exitCode, r.stdout.toString().trim()]).toEqual([version, 0, `-PappVersionName=${version} -PappVersionCode=${code}`])
    }
    // The tag, as the workflow has it, with its v.
    const v = Bun.spawnSync([process.execPath, script, 'v2026.12.17'], { stdout: 'pipe' })
    expect(v.stdout.toString().trim()).toBe('-PappVersionName=2026.12.17 -PappVersionCode=26121799')
    expect(Bun.spawnSync([process.execPath, script], { stderr: 'pipe' }).exitCode).toBe(2)
  })
})
