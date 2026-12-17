// Exposure (`/exposure`): what each agent on this computer can reach and what you would lose if the computer
// died, from /api/exposure (commands/exposure-routes.ts). The biggest exposures come first, in plain words;
// each agent folds open for its details; then this computer's browsers, files and backups. It only shows:
// no value of any setting is ever on this page. One button asks the Maintainer for a review in its chat.

import { useState } from 'react'
import { api, type ExposureReport } from '../api.ts'
import { Badge } from '../components/ui/badge.tsx'
import { Button } from '../components/ui/button.tsx'
import { Card } from '../components/ui/card.tsx'
import { Empty, ErrorBox, Loading } from '../components/basics.tsx'
import { Section, SectionStack } from '../components/Section.tsx'
import { usePoll } from '../hooks.ts'

type Agent = ExposureReport['agents'][number]

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5 py-1.5 text-sm sm:flex-row sm:gap-3">
    <div className="shrink-0 text-xs text-faint sm:w-28 sm:pt-0.5">{label}</div>
    <div className="min-w-0 break-words">{children}</div>
  </div>
)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function AgentCard({ a }: { a: Agent }) {
  const secrets = a.env.filter(e => e.secret)
  const off = a.permission.kind === 'skip-all-checks'
  return (
    <Card className="gap-0 py-0" data-testid={`exposure-agent-${a.name}`}>
      <details className="group" open={off}>
        <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5">
          <span className="font-medium">{a.name}</span>
          {a.maintainer && <Badge variant="outline">Maintainer</Badge>}
          {a.stopped && <Badge variant="outline">stopped</Badge>}
          <Badge variant={off ? 'destructive' : a.permission.kind === 'auto' ? 'ok' : 'warn'}>{off ? 'checks off' : a.permission.kind === 'auto' ? 'auto mode' : a.permission.label}</Badge>
          {secrets.length > 0 && <Badge variant="warn">{plural(secrets.length, 'secret')}</Badge>}
          {(a.browser.chrome || a.browser.computerUse) && <Badge variant="warn">browser</Badge>}
        </summary>
        <div className="flex flex-col divide-y divide-line border-t border-line px-4 pb-2">
          <Row label="Runs">{a.harness}{a.model ? `, ${a.model}` : ''}; {a.permission.label}</Row>
          <Row label="Environment">
            {a.env.length === 0 ? 'nothing set' : (
              <span className="flex flex-wrap gap-1">
                {a.env.map(e => <Badge key={e.name} variant={e.secret ? 'warn' : 'outline'} title={e.secret ? 'looks like a secret' : undefined}>{e.name}{e.secret ? ' · secret' : ''}</Badge>)}
              </span>
            )}
            <div className="mt-1 text-xs text-faint">Names only. Values are never shown.</div>
          </Row>
          <Row label="May do without asking">{a.allow.length ? a.allow.map(g => `${g.tool}${g.broad ? ' (anything)' : ` (${g.rules})`}`).join(', ') : 'nothing pre-approved'}</Row>
          {a.deny.length > 0 && <Row label="Never">{a.deny.map(g => `${g.tool} (${g.rules})`).join(', ')}</Row>}
          <Row label="Tools">{[...a.mcp.map(m => `${m.name} (${m.where})`), ...a.plugins].join(', ') || 'none'}</Row>
          <Row label="Channels">{a.channels.join(', ') || 'none'}</Row>
          <Row label="Browser">{a.browser.chrome || a.browser.computerUse ? `yes, from ${(a.browser.via ?? []).join(', ')}` : 'no'}</Row>
          <Row label="Can write">{a.writes.map(w => <div key={w.path}>{w.path} <span className="text-xs text-faint">{w.what}</span></div>)}</Row>
          <Row label="Reached by">{a.reach.telegramAllowlist === null ? 'no Telegram list' : plural(a.reach.telegramAllowlist, 'Telegram sender')}; {plural(a.reach.people, 'person', 'people')} on the dashboard</Row>
        </div>
      </details>
    </Card>
  )
}

export function ExposureView() {
  const state = usePoll(() => api.exposure(), 60_000)
  const [asked, setAsked] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const r = state.data
  if (!r) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Checking what your agents can reach" />
  const ask = async () => {
    setBusy(true)
    try {
      const x = await api.askExposureReview()
      setAsked({ ok: true, text: `Asked ${x.maintainer}. It will answer in its chat.` })
    } catch (e) {
      setAsked({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally { setBusy(false) }
  }
  const c = r.computer
  return (
    <SectionStack className="max-w-[640px]" data-testid="exposure">
      <h1 className="page m-0">Exposure</h1>
      <p className="m-0 text-sm text-dim">What your agents can reach, and what you would lose if this computer died. This page only looks; it changes nothing.</p>
      <div className="flex flex-col gap-1.5">
        <Button type="button" size="lg" className="min-h-11 w-full sm:w-fit" disabled={busy} onClick={ask} data-testid="exposure-ask">Ask the Maintainer to review</Button>
        {asked && <p role="status" className={`m-0 text-xs ${asked.ok ? 'text-faint' : 'text-err'}`}>{asked.text}</p>}
      </div>

      <Section title="Biggest exposures" testid="exposure-biggest">
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {r.biggest.map((b, i) => (
            <li key={b.key}><Card className="flex-row items-start gap-3 px-4 py-3 text-sm"><span className="w-4 shrink-0 text-faint">{i + 1}</span><span className="min-w-0">{b.text}</span></Card></li>
          ))}
        </ol>
      </Section>

      <Section title="Agents" note={String(r.agents.length)} testid="exposure-agents">
        {r.agents.length === 0 ? <Empty>No agents on this computer.</Empty> : <div className="flex flex-col gap-2">{r.agents.map(a => <AgentCard key={a.name} a={a} />)}</div>}
      </Section>

      <Section title="This computer">
        <Card className="gap-0 divide-y divide-line px-4 py-1">
          <Row label="Sign-in">{c.signIn.required ? 'Required' : 'Not required'}; {plural(c.signIn.passkeys, 'passkey')}, {plural(c.signIn.devices, 'approved device')}, {plural(c.signIn.people, 'person', 'people')}</Row>
          <Row label="Chrome profiles">
            {c.browserProfiles.profiles.length === 0 ? 'none found' : c.browserProfiles.profiles.map(p => <div key={p.dir}>{p.name} <span className="text-xs text-faint">{p.dir}{p.lastUsed ? ' · last used (the one Claude in Chrome opens)' : ''}</span></div>)}
          </Row>
          <Row label="Kept on disk">{c.secretsOnDisk.filter(s => s.present).map(s => <div key={s.path}>{s.path} <span className="text-xs text-faint">{s.kind}</span></div>)}</Row>
        </Card>
      </Section>

      <Section title="Backup" testid="exposure-backup">
        <Card className="gap-0 divide-y divide-line px-4 py-1">
          {c.backup.brains.map(b => (
            <Row key={b.path} label={`Brain: ${b.agents.join(', ')}`}>
              {b.remote ? <>{b.remote}<div className="text-xs text-faint">last commit pushed {b.lastPush ? b.lastPush.slice(0, 16).replace('T', ' ') : 'unknown'}{b.gitCrypt ? ' · encrypted with git-crypt' : ''}</div></> : <span className="text-err">no git remote: only on this computer</span>}
            </Row>
          ))}
          <Row label="Not backed up">{c.backup.notBackedUp.map(n => <div key={n}>{n}</div>)}</Row>
        </Card>
        <p className="m-0 text-sm" data-testid="exposure-lose">{c.backup.youLose}</p>
      </Section>
    </SectionStack>
  )
}
