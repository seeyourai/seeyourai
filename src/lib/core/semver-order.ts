// Semver order, with no imports: the dashboard's page uses it too (release-version.ts runs git).

/**
 * Semver precedence (semver.org §11), for where Bun is not: under Node, in an app. Build
 * metadata (`+…`) is ignored; a pre-release is below its release; pre-release identifiers
 * compare numerically when both are numbers, a number below a word, words by ASCII.
 */
export function semverOrder(a: string, b: string): -1 | 0 | 1 {
  const split = (v: string) => {
    const s = v.split('+')[0]!
    const dash = s.indexOf('-')
    return { core: (dash < 0 ? s : s.slice(0, dash)).split('.').map(Number), pre: dash < 0 ? null : s.slice(dash + 1).split('.') }
  }
  const sign = (d: number): -1 | 0 | 1 => (d < 0 ? -1 : d > 0 ? 1 : 0)
  const x = split(a), y = split(b)
  for (let i = 0; i < 3; i++) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return sign((x.core[i] ?? 0) - (y.core[i] ?? 0))
  if (!x.pre || !y.pre) return x.pre ? -1 : y.pre ? 1 : 0
  const num = /^[0-9]+$/
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1
    if (p === q) continue
    if (num.test(p) && num.test(q)) return sign(Number(p) - Number(q))
    if (num.test(p) || num.test(q)) return num.test(p) ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}
