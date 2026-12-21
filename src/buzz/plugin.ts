// The Buzz plugin, bundled with seeyourai. The usual way in is the dashboard's "Add Buzz Plugin" link
// (install-link.ts), which has Buzz take the plugin from this repository (channels/buzz/plugin).
// The by-hand way is the folder written here: Settings → Plugins → Add, choose the folder. Both are
// the same generic plugin: no install path is written into it. Its `bridge` process finds the
// install through the install pointer (plugin-manifest.ts, lib/core/install-pointer.ts).
//
//   <home>/buzz/plugin/manifest.json   the plugin's id and its launcher (the same file as in the repository)
//   <home>/buzz/plugin/plugin.js       the plugin (channels/buzz/plugin/plugin.js)
//
// Written when Buzz is turned on for an agent, and again whenever the dashboard looks and it differs.
// Buzz keeps its own copy until the plugin is updated there.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buzzRoot } from '../../channels/buzz/buzz.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { assets } from '../lib/core/assets.ts'
import { PRODUCT } from '../lib/core/product.ts'
import { manifestText } from './plugin-manifest.ts'

/**
 * The plugin's id. seeyourai's own, not a person's: a plugin made by hand earlier under another id
 * is a different plugin in Buzz. Its Buzz agents are not adopted by this one; remove the old plugin
 * in Buzz when adding this, or both will sync an agent for each seeyourai agent.
 */
export const BUZZ_PLUGIN_ID = PRODUCT.buzzPluginId

export const buzzPluginDir = (home: string): string => join(buzzRoot(home), 'plugin')

export interface PluginInstall {
  /** The folder to choose in Buzz. */
  dir: string
  /** Something was written (it was missing, or had changed). */
  changed: boolean
}

const same = async (file: string, text: string): Promise<boolean> => (await readFile(file, 'utf8').catch(() => null)) === text

/** Writes the plugin folder when it is missing or out of date. Throws if it cannot be written. */
export async function installBuzzPlugin(home: string): Promise<PluginInstall> {
  const dir = buzzPluginDir(home)
  const files: [string, string][] = [
    ['manifest.json', manifestText()],
    ['plugin.js', await assets().read('channels/buzz/plugin/plugin.js')],
  ]
  let changed = false
  await mkdir(dir, { recursive: true, mode: 0o700 })
  for (const [name, text] of files) {
    if (await same(join(dir, name), text)) continue
    await writeFileAtomic(join(dir, name), text, { mode: 0o644 })
    changed = true
  }
  return { dir, changed }
}
