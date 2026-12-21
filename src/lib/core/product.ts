// The names a person sees outside the dashboard, and the ones other programs look for, in ONE place,
// so a rename is a change here (plus `bun src/buzz/plugin-manifest.ts --write` for the Buzz
// plugin's committed manifest). The dashboard's own name, icon and colours come from the brand pack
// (brand.ts, brand/README.md); these are the constants that code outside the page needs synchronously.

import { brandName } from './brand.ts'

export interface Product {
  readonly name: string
  readonly cli: string
  readonly site: string
  readonly repository: string
  readonly pointerDir: string
  readonly buzzPluginId: string
  readonly buzzPluginPath: string
}

export const PRODUCT: Product = {
  /** What a person calls it. */
  get name() { return brandName() },
  /** The command. */
  cli: 'seeyourai',
  /** Where to install it from. */
  site: 'https://seeyour.ai',
  /** The public source repository, owner/name. */
  repository: 'seeyourai/seeyourai',
  /** The folder the one-per-user install pointer lives in (next to other apps' settings). */
  pointerDir: 'seeyourai',
  /** The Buzz plugin: its id (stable: a different id is a different plugin in Buzz) and its folder in the repository. */
  buzzPluginId: 'seeyourai.buzz',
  buzzPluginPath: 'channels/buzz/plugin',
}

/** What the Buzz plugin says when no install is found. */
export const notInstalledMessage = (p: Pick<Product, 'name' | 'site'> = PRODUCT): string =>
  `${p.name} isn't installed on this computer. Install it from ${p.site}, then try again.`
