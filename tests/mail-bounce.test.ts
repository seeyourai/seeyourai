// A rate-limited / hop-exceeded / runaway mail message must never be a SILENT
// drop from the sender's side. The recipient dead-letters it and alerts the
// operator; these tests cover the missing third leg — an inert postmaster
// non-delivery receipt (NDR) mailed back to the SENDER — and its loop-safety:
// never bounce a bounce, never bounce a benign duplicate, dedupe so a flood
// can't become a reverse-flood, and same-host-only for now.
//
// Fixtures are inert: senders are obviously-fake names, never a real bot/host.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildBounce, planBounce, POSTMASTER, buildMail, type MailRecord } from '../channels/mail/mail.ts'
import { bounceableReason } from '../channels/mail/loop-guard.ts'
import { mkdtemp } from './tmp'

describe('bounceableReason — which drops the sender is entitled to know about', () => {
  test('a benign duplicate is NOT bounced (would ping-pong with a retrying sender)', () => {
    expect(bounceableReason('duplicate')).toBe(false)
  })
  test('real non-deliveries ARE bounced', () => {
    for (const r of ['hop-limit', 'runaway-thread', 'rate-pair', 'rate-global'] as const) {
      expect(bounceableReason(r)).toBe(true)
    }
  })
  test('undefined reason is not bounceable', () => {
    expect(bounceableReason(undefined)).toBe(false)
  })
})

describe('buildBounce — the NDR is inert and unmistakable', () => {
  const ndr = buildBounce({ to: 'fixture-sender', recipient: 'fixture-recipient', reason: 'rate-pair', detail: '21 msgs within window', subject: 'weekly sync' })
  test('comes FROM the postmaster and is flagged ndr (so it is never bounced again)', () => {
    expect(ndr.from).toBe(POSTMASTER)
    expect(ndr.ndr).toBe(true)
  })
  test('addressed back to the original sender, subject marks it undelivered', () => {
    expect(ndr.to).toBe('fixture-sender')
    expect(ndr.subject).toBe('undelivered: weekly sync')
  })
  test('body names the reason and tells the agent NOT to reply or auto-resend', () => {
    expect(ndr.body).toContain('NON-DELIVERY')
    expect(ndr.body).toContain('rate-pair')
    expect(ndr.body).toContain('21 msgs within window')
    expect(ndr.body.toLowerCase()).toContain('do not')
    expect(ndr.body.toLowerCase()).toContain('resend')
  })
  test('starts a fresh thread at hops 1 — never inherits the dropped thread depth', () => {
    expect(ndr.hops).toBe(1)
  })
})

describe('planBounce — loop-safety gate (real fs against a temp mail dir)', () => {
  let mailRoot: string
  const SELF = 'fixture-recipient'
  const rec = (over: Partial<MailRecord> = {}): MailRecord =>
    buildMail({ from: 'fixture-sender', to: SELF, subject: 'hi', body: 'TEST-FIXTURE-DO-NOT-ACT', ...over }) as MailRecord

  beforeEach(async () => {
    mailRoot = await mkdtemp(join(tmpdir(), 'syai-bounce-'))
    await mkdir(join(mailRoot, 'fixture-sender', 'inbox'), { recursive: true }) // sender has a local mailbox
  })
  afterEach(async () => {
    await rm(mailRoot, { recursive: true, force: true })
  })

  test('a real drop from a LOCAL sender → an NDR is planned back to it', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: rec(), reason: 'rate-pair', detail: 'flood', bounceable: true })
    expect('ndr' in p).toBe(true)
    if ('ndr' in p) {
      expect(p.sender).toBe('fixture-sender')
      expect(p.ndr.to).toBe('fixture-sender')
      expect(p.ndr.from).toBe(POSTMASTER)
      expect(p.dedupeKey).toBe('fixture-sender:rate-pair')
    }
  })

  test('a benign duplicate → skip (not bounceable)', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: rec(), reason: 'duplicate', bounceable: false })
    expect(p).toEqual({ skip: 'not-bounceable' })
  })

  test('NEVER bounce a bounce — an ndr record is skipped', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: { ...rec(), ndr: true }, reason: 'rate-pair', bounceable: true })
    expect(p).toEqual({ skip: 'is-ndr' })
  })

  test('NEVER bounce a message from the postmaster itself', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: { ...rec(), from: POSTMASTER }, reason: 'rate-pair', bounceable: true })
    expect(p).toEqual({ skip: 'is-ndr' })
  })

  test('a message that is somehow from SELF is not bounced to ourselves', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: { ...rec(), from: SELF }, reason: 'rate-pair', bounceable: true })
    expect(p).toEqual({ skip: 'no-sender' })
  })

  test('a CROSS-HOST sender (bot@host) is skipped for now (needs daemon routing), not silently bounced wrong', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: { ...rec(), from: 'fixture-sender@fixture-host' }, reason: 'rate-pair', bounceable: true })
    expect(p).toEqual({ skip: 'cross-host' })
  })

  test('a local sender with NO mailbox dir → nothing to bounce into', () => {
    const p = planBounce({ mailDir: mailRoot, self: SELF, rec: { ...rec(), from: 'never-ran-bot' }, reason: 'rate-pair', bounceable: true })
    expect(p).toEqual({ skip: 'no-local-mailbox' })
  })
})
