// `seeyourai backup create|verify|restore`: one archive of this install to take with you.

import { parseArgs } from '../lib/core/args.ts'
import { createBackup, refuseTarget, restoreBackup, verifyBackup } from '../lib/system/backup.ts'
import { die, harnessVersion, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const kb = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)

const USAGE = 'usage: seeyourai backup create [--out DIR] [--verify] | verify <archive> | restore <archive> --target <new empty dir>'

const backup: Command = {
  name: 'backup',
  startsDaemon: false,
  help: [
    '  seeyourai backup create [--out DIR] [--verify]       [whole computer] one .tar.gz of this install (settings, sign-in, agent config and data, schedules, mail); contains SECRETS',
    '  seeyourai backup verify <archive>                    re-read it: every hash in its manifest, each database opens',
    '  seeyourai backup restore <archive> --target <dir>    unpack into a NEW empty folder (never the live home); starts and stops nothing',
  ],
  run: cmdBackup,
}

async function cmdBackup(args: string[]): Promise<void> {
  const [verb, ...rest] = args
  if (verb === 'create') return create(rest)
  if (verb === 'verify') return verify(rest)
  if (verb === 'restore') return restore(rest)
  die(USAGE)
}

async function create(args: string[]): Promise<void> {
  const { values, bools } = parseArgs(args, { valueFlags: ['out'], boolFlags: ['verify'] })
  const { archive, manifest } = await createBackup({ home: SEEYOURAI_HOME, outDir: values.out ?? process.cwd(), version: harnessVersion() })
  const bytes = manifest.files.reduce((n, f) => n + f.size, 0)
  const out = (s: string) => process.stdout.write(s + '\n')
  out(`Wrote ${archive} (${manifest.files.length} files, ${kb(bytes)} before compression).`)
  out('WARNING: this archive contains secrets (bot tokens, sign-in and device files). It is readable by you only (mode 600). Keep it somewhere private; never share or publish it.')
  const copied = manifest.brains.filter(b => b.inBackup)
  if (copied.length) out(`Agent folders with no git, copied into it: ${copied.map(b => b.agent).join(', ')}`)
  const outside = manifest.brains.filter(b => !b.inBackup)
  if (outside.length) {
    out('Agent brains are not in it. They have their own git remote:')
    for (const b of outside) out(`  ${b.agent}: ${b.path}  ${b.remote ?? '(no remote)'}  ${b.head?.slice(0, 12) ?? ''}${b.note ? `  [${b.note}]` : ''}`)
  }
  if (manifest.skipped.length) {
    out(`Left out (${manifest.skipped.length}, each with its reason in manifest.json):`)
    for (const s of manifest.skipped.slice(0, 15)) out(`  ${s.path}: ${s.reason}`)
    if (manifest.skipped.length > 15) out(`  ... and ${manifest.skipped.length - 15} more`)
  }
  if (bools.verify) {
    const r = await verifyBackup(archive)
    if (!r.ok) die(`verify FAILED:\n  ${r.problems.join('\n  ')}`)
    out(`Verified: ${r.filesChecked} files match their hashes, ${r.databasesChecked} databases open.`)
  }
}

async function verify(args: string[]): Promise<void> {
  const { positionals } = parseArgs(args)
  const archive = positionals[0] ?? die(USAGE)
  const r = await verifyBackup(archive)
  if (!r.ok) die(`verify FAILED for ${archive}:\n  ${r.problems.join('\n  ')}`)
  process.stdout.write(`OK: ${r.filesChecked} files match their hashes, ${r.databasesChecked} databases open (made ${r.manifest!.created}, version ${r.manifest!.version}).\n`)
}

async function restore(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs(args, { valueFlags: ['target'] })
  const archive = positionals[0] ?? die(USAGE)
  const target = values.target ?? die('restore needs --target <a new, empty folder>')
  const refusal = await refuseTarget(target, [SEEYOURAI_HOME])
  if (refusal) die(refusal)
  const r = await restoreBackup(archive, target, [SEEYOURAI_HOME]).catch(e => die(e instanceof Error ? e.message : String(e)))
  const out = (s: string) => process.stdout.write(s + '\n')
  out(`Restored ${r.filesRestored} files into ${r.target}. Nothing was started, stopped or changed.`)
  out(`Look at it: ls ${r.target}/ ; the files are under it as they were under the home (bots/, config, data/, ...).`)
  out('Switching this computer to the restored copy is a separate, manual step. Nothing here does it; stop the agents and the dashboard yourself first.')
  const outside = r.manifest.brains.filter(b => !b.inBackup)
  if (outside.length) {
    out('Agent brains are not in the archive; clone them again from:')
    for (const b of outside) out(`  ${b.agent}: ${b.remote ?? '(no remote)'} at ${b.head?.slice(0, 12) ?? '?'}`)
  }
}

export const backupCommands: Command[] = [backup]
