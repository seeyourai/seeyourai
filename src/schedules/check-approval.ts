// Owner approval store for schedule `when:` checks.
//
// A `when:` command runs on the owner's computer as a shell command from the tick,
// outside the agent's own permission checks. It must NOT run until the owner
// approves that exact command and timeout. Approvals live OUTSIDE the agent's brain
// in `<seeyourai home>/schedule-checks-approved.json` (mode 0600), written only by
// the daemon or CLI.

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

export const APPROVED_CHECKS_FILE = 'schedule-checks-approved.json'

export type ApprovalDecision = 'approved' | 'declined'
export type ApprovalStatus = 'pending' | ApprovalDecision

export interface ApprovedCheckEntry {
  agent: string
  schedule: string
  hash: string
  command: string
  timeoutSec: number
  decision: ApprovalDecision
  decidedAt: number
}

export const approvedChecksPath = (home: string): string => join(home, APPROVED_CHECKS_FILE)

/** Sha256 of the exact command and its timeout. Changing either changes the hash and requires re-approval. */
export function checkCommandHash(command: string, timeoutSec: number): string {
  return createHash('sha256').update(JSON.stringify([command, timeoutSec])).digest('hex')
}

export const approvalKey = (agent: string, schedule: string): string => `${agent}/${schedule}`

function isEntry(v: unknown): v is ApprovedCheckEntry {
  const x = v as ApprovedCheckEntry | null
  return !!x && typeof x === 'object'
    && typeof x.agent === 'string'
    && typeof x.schedule === 'string'
    && typeof x.hash === 'string'
    && typeof x.command === 'string'
    && typeof x.timeoutSec === 'number' && Number.isFinite(x.timeoutSec)
    && (x.decision === 'approved' || x.decision === 'declined')
    && typeof x.decidedAt === 'number' && Number.isFinite(x.decidedAt)
}

export function readApprovedChecks(home: string): Record<string, ApprovedCheckEntry> {
  try {
    const raw = JSON.parse(readFileSync(approvedChecksPath(home), 'utf8')) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, ApprovedCheckEntry> = {}
    for (const [k, v] of Object.entries(raw)) {
      if (isEntry(v)) out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

export function writeApprovedChecks(home: string, map: Record<string, ApprovedCheckEntry>): void {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(approvedChecksPath(home), JSON.stringify(map, null, 2) + '\n', { mode: 0o600 })
}

/** Current approval status for `(agent, schedule)` given its exact command and timeout. */
export function checkApprovalStatus(home: string, agent: string, schedule: string, command: string, timeoutSec: number): ApprovalStatus {
  const entry = readApprovedChecks(home)[approvalKey(agent, schedule)]
  if (!entry) return 'pending'
  if (entry.agent !== agent || entry.schedule !== schedule) return 'pending'
  if (entry.hash !== checkCommandHash(command, timeoutSec)) return 'pending'
  return entry.decision
}

export function isCheckApproved(home: string, agent: string, schedule: string, command: string, timeoutSec: number): boolean {
  return checkApprovalStatus(home, agent, schedule, command, timeoutSec) === 'approved'
}

export function recordCheckDecision(home: string, spec: {
  agent: string
  schedule: string
  command: string
  timeoutSec: number
  decision: ApprovalDecision
  decidedAt?: number
}): ApprovedCheckEntry {
  const map = readApprovedChecks(home)
  const entry: ApprovedCheckEntry = {
    agent: spec.agent,
    schedule: spec.schedule,
    hash: checkCommandHash(spec.command, spec.timeoutSec),
    command: spec.command,
    timeoutSec: spec.timeoutSec,
    decision: spec.decision,
    decidedAt: spec.decidedAt ?? Date.now(),
  }
  map[approvalKey(spec.agent, spec.schedule)] = entry
  writeApprovedChecks(home, map)
  return entry
}
