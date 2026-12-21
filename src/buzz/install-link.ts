// The "Add Buzz Plugin" link: Buzz's app takes a plugin from a git source,
//   buzz://plugin-install?repository=<owner%2Frepo>&ref=<ref>&path=<folder>
// and refuses keys it does not know, so the link cannot carry a local path (the plugin finds this
// install through the install pointer instead). The ref is a moving branch, not the tag this computer
// runs: the release workflow advances it to each release (BUZZ_PLUGIN_REF), so the chat app's
// "Check for updates" finds newer plugin code. A tag ref would stay pinned to what was installed.
// A build that is not a release (a +prN test build, a dev version) gets no link: the by-hand folder is the way.

import { isReleaseVersion } from '../lib/core/release-version.ts'
import { PRODUCT, type Product } from '../lib/core/product.ts'

/** The branch .github/workflows/release.yml force-moves to the commit of every release tag. */
export const BUZZ_PLUGIN_REF = 'buzz-plugin'

export function buzzInstallLink(version: string | null | undefined, p: Pick<Product, 'repository' | 'buzzPluginPath'> = PRODUCT): string | null {
  const v = (version ?? '').trim()
  if (!isReleaseVersion(v)) return null
  const q = new URLSearchParams({ repository: p.repository, ref: BUZZ_PLUGIN_REF, path: p.buzzPluginPath })
  // URLSearchParams spells a space "+"; there are none here, and "/" is "%2F" as Buzz expects.
  return `buzz://plugin-install?${q.toString()}`
}
