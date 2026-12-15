// The "Add Buzz Plugin" link: Buzz's app takes a plugin from a git source,
//   buzz://plugin-install?repository=<owner%2Frepo>&ref=<ref>&path=<folder>
// and refuses keys it does not know, so the link cannot carry a local path (the plugin finds this
// install through the install pointer instead). The ref is the release tag this computer runs, so
// Buzz gets the plugin that matches it. A build that is not a release (a +prN test build, a dev
// version) names no tag that exists, so there is no link: the by-hand folder is the way.

import { isReleaseVersion } from '../core/release-version.ts'
import { PRODUCT, type Product } from '../core/product.ts'

export function buzzInstallLink(version: string | null | undefined, p: Pick<Product, 'repository' | 'buzzPluginPath'> = PRODUCT): string | null {
  const v = (version ?? '').trim()
  if (!isReleaseVersion(v)) return null
  const q = new URLSearchParams({ repository: p.repository, ref: `v${v}`, path: p.buzzPluginPath })
  // URLSearchParams spells a space "+"; there are none here, and "/" is "%2F" as Buzz expects.
  return `buzz://plugin-install?${q.toString()}`
}
