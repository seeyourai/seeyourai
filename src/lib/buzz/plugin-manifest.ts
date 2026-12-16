// The Buzz plugin's manifest (channels/buzz/plugin/manifest.json), made from the product constants
// (lib/core/product.ts). The plugin is added to Buzz from this repository, so nothing about one
// install is written into it. Its `bridge` host process is a small sh launcher that reads the install
// pointer (lib/core/install-pointer.ts), picks an install and runs `<binary> internal buzz-bridge`.
// It never downloads or runs anything else.
//
// The committed manifest.json must equal pluginManifest(); a test checks it. After a rename:
//   bun src/lib/buzz/plugin-manifest.ts --write

import { PRODUCT, notInstalledMessage, type Product } from '../core/product.ts'

/** Exit status of the launcher when no install is found. */
export const NOT_INSTALLED_EXIT = 78

/**
 * Which install: SEEYOURAI_BUZZ_HOME (the plugin's optional setting) names one by home folder;
 * without it the newest started is first, which is the only one when there is one. The first whose
 * command still exists runs.
 */
export function launcherScript(p: Product = PRODUCT): string {
  return [
    'case "$(uname -s)" in',
    `  Darwin) f="$HOME/Library/Application Support/${p.pointerDir}/installs.json";;`,
    `  *) f="\${XDG_CONFIG_HOME:-$HOME/.config}/${p.pointerDir}/installs.json";;`,
    'esac',
    'list=""',
    'if [ -r "$f" ]; then',
    `  list=$(awk -v want="\${SEEYOURAI_BUZZ_HOME:-}" '`,
    '    function val(s,  v) { v = s; sub(/^[^:]*:[ ]*"/, "", v); sub(/",?[ ]*$/, "", v); gsub(/\\\\"/, "\\"", v); gsub(/\\\\\\\\/, "\\\\", v); return v }',
    '    /"home":/ { h = val($0) }',
    '    /"binary":/ { b = val($0) }',
    '    /"startedAt":/ { s = val($0); if (want == "" || want == h) printf "%s\\t%s\\t%s\\n", s, b, h }',
    '  \' "$f" | sort -r)',
    'fi',
    'tab=$(printf "\\t")',
    // The list is read on fd 3, so the command run below keeps the plugin's own stdin: `say --json`
    // gets its message there. Read from fd 0, the here-document would be the command's stdin.
    'while IFS="$tab" read -r s b h <&3; do',
    // Only an absolute path to a file named like the command, with an absolute home: a relative
    // path or another program named in the file is skipped, never run.
    `  case "$b" in /*/${p.cli}) ;; *) continue;; esac`,
    '  case "$h" in /*) ;; *) continue;; esac',
    '  if [ -f "$b" ] && [ -x "$b" ]; then SEEYOURAI_HOME="$h" exec "$b" internal buzz-bridge "$@" 3<&-; fi',
    'done 3<<EOF',
    '$list',
    'EOF',
    `echo "${notInstalledMessage(p)}" >&2`,
    `exit ${NOT_INSTALLED_EXIT}`,
  ].join('\n')
}

export function pluginManifest(p: Product = PRODUCT): object {
  return {
    id: p.buzzPluginId,
    name: p.name,
    apiVersion: 1,
    description: `Talk to your ${p.cli} agents from Buzz.`,
    discovery: { category: 'agents', tags: ['coding-agents'] },
    host: { processes: [{ id: 'bridge', program: 'sh', args: ['-c', launcherScript(p), 'bridge'] }] },
  }
}

export const manifestText = (p: Product = PRODUCT): string => `${JSON.stringify(pluginManifest(p), null, 2)}\n`

if (import.meta.main && process.argv.includes('--write')) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(new URL('../../../channels/buzz/plugin/manifest.json', import.meta.url), manifestText())
}
