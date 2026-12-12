// What a job record keeps of the agent package it was sent: the file list with sizes, the MCP server names, the warnings,
// the notes left out and why, and the total. Never a file's text and never an env value, so the owner can audit a past
// job ("what was it given?") after the package itself is deleted. Pure and import-light: the dashboard uses it too.

import type { PackagePart, PackageView } from './package-view-types.ts'
import type { JobPackage } from './run-record.ts'

/** The most a manifest may weigh as JSON; a longer one is cut and says how much. */
export const MANIFEST_MAX_BYTES = 20 * 1024

export interface JobManifest {
  /** Every file that went in: its path, part and size. Cut from the end (memory first) when over the cap. */
  files: { path: string; part: PackagePart; bytes: number }[]
  /** Counts of the whole package, true even when the list below was cut. */
  counts: { instructions: number; skills: number; memory: number; mcp: number }
  /** MCP server names only. */
  mcpServers: string[]
  warnings: string[]
  /** Skills that did not go in, and why. */
  leftOut: { name: string; why: string }[]
  /** All the files' bytes. */
  bytes: number
  /** Entries dropped to keep the manifest small: files, warnings, left-out skills, MCP names. Absent = none. */
  omitted?: { files: number; warnings: number; leftOut: number; mcpServers: number }
}

interface BuiltLike {
  parts: { path: string; part: PackagePart; bytes: number }[]
  warnings: string[]
  mcpServers: string[]
  record: { bytes: number }
}

const LEFT_OUT = /^skill '([^']+)' was left out: (.*)$/
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

const size = (m: JobManifest) => new TextEncoder().encode(JSON.stringify(m)).length

/** The manifest of a built package (lists and sizes only), cut to MANIFEST_MAX_BYTES. */
export function jobManifestOf(b: BuiltLike): JobManifest {
  const skillNames = new Set(b.parts.filter(p => p.part === 'skills').map(p => p.path.split('/')[1] ?? ''))
  const leftOut = b.warnings.flatMap(w => { const m = LEFT_OUT.exec(w); return m ? [{ name: clip(m[1]!, 80), why: clip(m[2]!, 300) }] : [] })
  const m: JobManifest = {
    files: b.parts.map(p => ({ path: clip(p.path, 160), part: p.part, bytes: p.bytes })),
    counts: { instructions: b.parts.filter(p => p.part === 'instructions').length, skills: skillNames.size, memory: b.parts.filter(p => p.part === 'memory').length, mcp: b.mcpServers.length },
    mcpServers: b.mcpServers.map(s => clip(s, 80)),
    warnings: b.warnings.map(w => clip(w, 300)),
    leftOut,
    bytes: b.record.bytes,
  }
  return capManifest(m)
}

/** Drop entries from the end of the biggest lists until the JSON fits; record how many went. */
export function capManifest(m: JobManifest, max = MANIFEST_MAX_BYTES): JobManifest {
  const o = { files: 0, warnings: 0, leftOut: 0, mcpServers: 0 }
  const out: JobManifest = { ...m }
  const note = () => { out.omitted = { ...o } }
  for (const k of ['files', 'warnings', 'leftOut', 'mcpServers'] as const) {
    if (size(out) + 80 <= max) break
    const list = [...m[k]] as unknown[]
    // Binary-free simple loop: drop in chunks, then re-measure.
    while (list.length && size({ ...out, [k]: list, omitted: { ...o, [k]: m[k].length - list.length } }) + 80 > max) list.length = Math.max(0, list.length - Math.max(1, Math.ceil(list.length / 10)))
    ;(out as unknown as Record<string, unknown>)[k] = list
    o[k] = m[k].length - list.length
    note()
  }
  if (o.files + o.warnings + o.leftOut + o.mcpServers > 0) note()
  return out
}

/** "2 skills, 3 notes, 1 MCP server" style summary. */
export function manifestCounts(m: JobManifest): string {
  const n = (c: number, one: string, many = `${one}s`) => `${c} ${c === 1 ? one : many}`
  return [n(m.counts.instructions, 'instruction file'), n(m.counts.skills, 'skill'), n(m.counts.memory, 'memory note'), n(m.counts.mcp, 'MCP server')].join(', ')
}

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)

/** The lines `job status` prints under "package:"; `[]`-free plain text. */
export function manifestLines(p: JobPackage | undefined): string[] {
  if (!p) return []
  const m = p.manifest
  if (!m) return ['package: details weren\'t recorded for this job']
  const out = [`package: ${manifestCounts(m)}; ${m.files.length + (m.omitted?.files ?? 0)} files, ${kb(m.bytes)} in all`]
  for (const w of m.warnings) out.push(`  warning: ${w}`)
  for (const l of m.leftOut) out.push(`  left out: ${l.name}: ${l.why}`)
  if (m.omitted) out.push(`  (manifest cut to stay small: ${[['files', m.omitted.files], ['warnings', m.omitted.warnings], ['left-out skills', m.omitted.leftOut], ['MCP names', m.omitted.mcpServers]].filter(([, n]) => (n as number) > 0).map(([k, n]) => `${n} ${k}`).join(', ')} not listed; --json has the rest of what is kept)`)
  return out
}

/**
 * A recorded manifest as the same view the Package tab draws, with no file text (the rows are plain, not openable).
 * Skill notes (the cleaned-file warnings) are matched the way packageView matches them.
 */
export function manifestView(p: JobPackage): PackageView | null {
  const m = p.manifest
  if (!m) return null
  const skills = new Map<string, PackageView['skills'][number]>()
  for (const f of m.files.filter(x => x.part === 'skills')) {
    const name = f.path.split('/')[1] ?? ''
    const v = skills.get(name) ?? { name, front: {}, files: [], notes: [] }
    v.files.push(f.path)
    skills.set(name, v)
  }
  for (const w of m.warnings) {
    const x = /^skills\/([^/]+)\/(.*)$/.exec(w)
    if (x) skills.get(x[1]!)?.notes.push(`${x[1]}/${x[2]}`)
  }
  return {
    text: '', package: p, skills: [...skills.values()], leftOut: m.leftOut, memoryNotes: [], warnings: m.warnings, mcpServers: m.mcpServers,
    files: m.files.map(f => ({ ...f, sha256: '' })), hasSharedIndex: m.files.some(f => f.path === 'memory/shared-MEMORY.md'),
  }
}
