// Buzz, the chat app, on this computer's page: one setting for the computer. Buzz has a single
// identity here, so there is no secret per agent: pick the agents Buzz may reach (or all of them,
// also ones made later) and switch each. Switching one restarts it if it is running, once its turn
// is over, and the row says where that stands (lib/buzz). The one step left is in Buzz itself:
// add the plugin (the Add Buzz Plugin link, or the folder this shows). The rules live on the server (GET/POST /api/buzz); this only
// shows what it says.

import { useEffect, useState } from 'react'
import { api, type BuzzChange, type BuzzResult } from '../api.ts'
import { buzzPluginStep, buzzRowState, restartsUnderWay } from '../buzz-state.ts'
import { copyText } from '../copy-text.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { Switch } from '@/components/ui/switch'
import { Empty } from './basics.tsx'
import { BotName } from './bot-badges.tsx'
import { Section } from './Section.tsx'

export function BuzzPanel({ isOwner = true }: { isOwner?: boolean }) {
  // Quicker while an agent is restarting, so "Restarting…" turns into "Connected" as it happens.
  const [fast, setFast] = useState(false)
  const poll = usePoll(api.buzz, fast ? 2_000 : 10_000, [fast])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [skipped, setSkipped] = useState<BuzzResult[]>([])
  const [copied, setCopied] = useState(false)
  const st = poll.data
  const underWay = !!st && restartsUnderWay(st.agents)
  useEffect(() => setFast(underWay), [underWay])
  // An older computer has no Buzz setting: nothing to show.
  if (!st) return null
  const all = st.config.agents === 'all'
  const on = st.agents.filter(a => a.on).length
  const step = buzzPluginStep(st)
  const locked = busy || !isOwner
  const run = async (go: () => Promise<{ results: BuzzResult[] }>) => {
    setBusy(true)
    setError(null)
    try {
      const r = await go()
      setSkipped(r.results.filter(x => x.skipped))
      poll.reload()
      setFast(true) // a restart may have started: look again soon
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const change = (c: BuzzChange) => run(() => api.setBuzz(c))
  // The plugin folder to choose in Buzz by hand, with a Copy button.
  const folder = step.dir && (
    <div className="row mt-2 gap-2">
      <code className="font-mono text-xs break-all" data-testid="buzz-plugin-dir" title={step.dir}>{step.shown}</code>
      <Button size="sm" variant="outline" data-testid="buzz-copy"
        onClick={() => void copyText(step.dir!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  )
  return (
    <Section title="Buzz" note={all ? 'all agents' : `${on} of ${st.agents.length} agents`} testid="buzz">
      <Card>
        <CardContent>
          <div className="row between gap-3">
            <div className="small muted">
              Talk to your agents from Buzz. Pick the agents it may reach: each gets its own agent in Buzz, with its name and picture. Nothing is switched on until you pick one.
            </div>
            <Badge variant={st.listener ? 'ok' : 'outline'} data-testid="buzz-listener">{st.listener ? 'Plugin connected' : 'Plugin not connected'}</Badge>
          </div>
          {st.listener && !all && !st.agents.some(a => a.wanted) && (
            <div className="small mt-3" data-testid="buzz-which">Buzz is connected. Which agents should it reach?</div>
          )}
          <div className="row mt-3 gap-2 flex-wrap">
            <span className="tiny faint">Agents Buzz may reach</span>
            <Button size="sm" variant={all ? 'outline' : 'default'} aria-pressed={!all} disabled={locked} data-testid="buzz-pick"
              onClick={() => void change({ mode: 'pick' })}>Pick agents</Button>
            <Button size="sm" variant={all ? 'default' : 'outline'} aria-pressed={all} disabled={locked} data-testid="buzz-all"
              onClick={() => void change({ mode: 'all' })}>All agents</Button>
          </div>
          {all && <div className="tiny faint mt-2">Includes agents you make later. Choose Pick agents to switch one off.</div>}
          {!isOwner && (
            <div className="row mt-2 gap-2 flex-wrap" data-testid="buzz-sign-in-note">
              <span className="tiny faint">These switches are locked because this browser is not signed in as the owner. Sign in again to change this.</span>
              <Button size="sm" variant="outline" data-testid="buzz-sign-in"
                onClick={() => location.assign(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)}>Sign in again</Button>
            </div>
          )}
          {st.agents.length === 0 ? (
            <div className="mt-3"><Empty>No agents on this computer yet.</Empty></div>
          ) : (
            <ItemGroup role={undefined} className="mt-3 gap-0 divide-y divide-border" data-testid="buzz-agents">
              {st.agents.map(a => {
                const row = buzzRowState(a)
                const working = a.restart !== null && a.restart.phase !== 'failed'
                return (
                  <Item key={a.agent} size="sm" className="rounded-none">
                    <ItemContent className="min-w-0 gap-0">
                      <div className="row small gap-2 flex-wrap">
                        <BotName bot={a.agent} picture />
                        {row && <Badge variant={row.tone} data-testid={`buzz-state-${a.agent}`} aria-live="polite">{row.text}</Badge>}
                        {a.restart?.phase === 'failed' && isOwner && (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => api.retryBuzzRestart(a.agent))}>Try again</Button>
                        )}
                      </div>
                      {row?.detail && <div className="tiny faint mt-1">{row.detail}</div>}
                      {a.refusal && <div className="tiny faint mt-1">Buzz cannot be given to this agent: {a.refusal}.</div>}
                    </ItemContent>
                    <Switch checked={all ? a.wanted : a.on || a.wanted} disabled={locked || working || all || !!a.refusal} aria-label={`Buzz for ${a.agent}`} data-testid={`buzz-switch-${a.agent}`}
                      onCheckedChange={v => void change({ agent: a.agent, on: v })} />
                  </Item>
                )
              })}
            </ItemGroup>
          )}
          {step.show && step.dir && (
            <div className="mt-3 rounded-card border border-line p-3" data-testid="buzz-plugin-step">
              {st.addLink ? (
                <>
                  <div className="row between gap-3 flex-wrap">
                    <div className="small">
                      One step in Buzz: add the plugin.
                      {step.connected ? ' It is connected.' : ' This turns to connected once Buzz has loaded it.'}
                    </div>
                    <Button size="sm" asChild data-testid="buzz-add"><a href={st.addLink}>Add Buzz Plugin</a></Button>
                  </div>
                  <details className="mt-2" data-testid="buzz-by-hand">
                    <summary className="tiny faint cursor-pointer">Add it by hand instead</summary>
                    <div className="tiny faint mt-2">In Buzz: <b>Settings → Plugins → Add</b>, then choose this folder.</div>
                    {folder}
                  </details>
                </>
              ) : (
                <>
                  <div className="small" data-testid="buzz-by-hand-only">
                    One step in Buzz: <b>Settings → Plugins → Add</b>, then choose this folder.
                    {step.connected ? ' It is connected.' : ' This turns to connected once Buzz has loaded it.'}
                    {' '}This build is not a release, so there is no one-click link.
                  </div>
                  {folder}
                </>
              )}
            </div>
          )}
          {skipped.length > 0 && (
            <div role="status" className="tiny mt-2 text-warn">
              Left alone: {skipped.map(r => `${r.agent} (${r.skipped})`).join('; ')}
            </div>
          )}
          {error && <div role="status" className="tiny mt-2 text-err">{error}</div>}
          <div className="tiny faint mt-3">Switching an agent restarts it if it is running, once it has finished what it is doing, so Buzz loads. An agent that is off is left alone.</div>
        </CardContent>
      </Card>
    </Section>
  )
}
