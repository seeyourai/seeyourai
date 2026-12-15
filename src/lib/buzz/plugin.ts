// The Buzz plugin, bundled with seeyourai: what the owner adds in Buzz (Settings → Plugins → Add,
// choose the folder). seeyourai writes the folder, so its manifest can name this install's own
// `seeyourai` command, which Buzz starts as the plugin's `bridge` host process
// (commands/buzz-bridge.ts): nothing to download, build or check out.
//
//   <home>/buzz/plugin/manifest.json   the plugin's id and its bridge process (this install's command baked in)
//   <home>/buzz/plugin/plugin.js       the plugin (channels/buzz/plugin/plugin.js)
//
// Written when Buzz is turned on for an agent, and again whenever the dashboard looks and it differs
// (an update of seeyourai that moves the command, or changes the plugin). Buzz keeps its own copy
// until the plugin is updated there.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buzzRoot } from '../../../channels/buzz/buzz.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { assets, launcherOf } from '../core/assets.ts'

/**
 * The plugin's id. seeyourai's own, not a person's: a plugin made by hand earlier under another id
 * is a different plugin in Buzz. Its Buzz agents are not adopted by this one; remove the old plugin
 * in Buzz when adding this, or both will sync an agent for each seeyourai agent.
 */
export const BUZZ_PLUGIN_ID = 'seeyourai.buzz'

export const buzzPluginDir = (home: string): string => join(buzzRoot(home), 'plugin')

/** Quoted for sh: a path with a space or a quote in it stays one word. */
const sh = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** The manifest: the bridge is `seeyourai internal buzz-bridge`, run by the command of this install and of this home. */
export function pluginManifest(home: string, harnessDir: string): object {
  return {
    id: BUZZ_PLUGIN_ID,
    name: 'See Your AI',
    apiVersion: 1,
    description: 'Talk to your seeyourai agents from Buzz.',
    discovery: { category: 'agents', tags: ['coding-agents'] },
    host: {
      processes: [
        {
          id: 'bridge',
          program: 'bash',
          args: ['-c', `export SEEYOURAI_HOME=${sh(home)}; exec ${sh(launcherOf(harnessDir))} internal buzz-bridge "$@"`, 'bridge'],
        },
      ],
    },
  }
}

export interface PluginInstall {
  /** The folder to choose in Buzz. */
  dir: string
  /** Something was written (it was missing, or had changed). */
  changed: boolean
}

const same = async (file: string, text: string): Promise<boolean> => (await readFile(file, 'utf8').catch(() => null)) === text

/** Writes the plugin folder when it is missing or out of date. Throws if it cannot be written. */
export async function installBuzzPlugin(home: string, harnessDir: string): Promise<PluginInstall> {
  const dir = buzzPluginDir(home)
  const files: [string, string][] = [
    ['manifest.json', JSON.stringify(pluginManifest(home, harnessDir), null, 2) + '\n'],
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
