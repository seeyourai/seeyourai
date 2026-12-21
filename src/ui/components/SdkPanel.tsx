// The Claude Agent SDK section of an agent's config (experimental): its Anthropic API key, shown
// only as set or not set (it is never sent to this page, revealed or not), its optional workspace
// ID, and how its runner is doing. The rules live on the server (commands/sdk-routes.ts,
// harness/claude-sdk/key.ts). The choice between Claude Code and the SDK
// is the Runs on list in the Model panel (BotSettings.tsx).

import { useEffect, useState } from 'react'
import { api, type SdkState } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** One line on how the runner is doing. */
export function sdkStatusLine(s: SdkState): string {
  const st = s.status
  if (!st || !st.current) return s.active ? 'Not running, or starting.' : 'Not on the Claude Agent SDK.'
  if (st.error && st.state === 'failed') return st.error
  const channels = Object.entries(st.channels).map(([c, v]) => `${c} ${v}`).join(', ')
  return `${st.state}${st.initialized ? '' : ' (starting)'}${st.providerOk ? ', Anthropic has answered' : ''}${channels ? ` · ${channels}` : ''}`
}

export function SdkPanel({ bot, edits, onChanged }: { bot: string; edits: number; onChanged: () => void }) {
  const [st, setSt] = useState<SdkState | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [ws, setWs] = useState('')

  const load = async () => {
    try {
      const s = await api.sdk(bot)
      setSt(s)
      setWs(s.workspaceId)
      setErr(null)
    } catch (e) { setErr(msg(e)) }
  }
  useEffect(() => { void load() }, [bot, edits])

  const act = async (what: string, fn: () => Promise<SdkState>) => {
    setBusy(what); setErr(null)
    try { setSt(await fn()); onChanged() } catch (e) { setErr(msg(e)) } finally { setBusy(null) }
  }
  // Cleared before it is sent: the field never holds a saved key.
  const saveKey = () => {
    const v = key.trim()
    setKey('')
    void act('key', () => api.sdkSetKey(bot, v))
  }
  const removeKey = () => {
    if (!window.confirm(`Remove ${bot}'s Anthropic API key? It cannot run on the Claude Agent SDK without one.`)) return
    void act('key', () => api.sdkRemoveKey(bot))
  }

  if (!st) return err ? <ErrorBox error={err} /> : <Loading what="Claude Agent SDK" />
  const interrupted = st.status?.current ? st.status.interrupted : 0

  return (
    <div className="mb-3 rounded-card border border-line p-3" data-testid="sdk-panel">
      {err && <ErrorBox error={err} />}
      <div className="text-sm font-semibold">Claude Agent SDK <span className="text-xs font-normal text-faint">experimental</span></div>
      <div className="mt-1 text-xs text-dim">
        {st.active ? 'This agent runs on the Claude Agent SDK with the API key below.' : 'Not in use: this agent runs on Claude Code. These settings wait until you switch it to the Agent SDK under Runs on.'}
      </div>

      <Label htmlFor="sdk-key" className="mt-3 mb-1 text-sm text-dim">Anthropic API key <Badge variant="outline" className="ml-1">secret</Badge></Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input id="sdk-key" className="min-w-0 flex-1 basis-64 font-mono" type="password" autoComplete="off" spellCheck={false}
          value={key} placeholder={st.keyConfigured ? '••••• configured — paste a new one to replace it' : 'sk-ant-…'}
          onChange={e => setKey(e.target.value)} />
        <Button disabled={!key.trim() || busy !== null} onClick={saveKey}>{busy === 'key' ? '…' : st.keyConfigured ? 'Replace' : 'Save'}</Button>
        {st.keyConfigured && <Button variant="ghost" disabled={busy !== null} onClick={removeKey}>Remove</Button>}
      </div>
      <div className="mt-1 text-xs text-faint">
        {st.keyConfigured ? 'Configured. It is kept in a private file outside the agent folder and is never shown again.' : 'Not set.'}
      </div>

      <Label htmlFor="sdk-workspace" className="mt-3 mb-1 text-sm text-dim">Workspace ID <span className="text-xs text-faint">optional</span></Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input id="sdk-workspace" className="min-w-0 flex-1 basis-64 font-mono" autoComplete="off" spellCheck={false}
          value={ws} placeholder="wrkspc_… (only for an organization-scoped key)" onChange={e => setWs(e.target.value)} />
        <Button disabled={ws.trim() === st.workspaceId || busy !== null} onClick={() => void act('ws', () => api.sdkWorkspace(bot, ws.trim()))}>
          {busy === 'ws' ? '…' : 'Save'}
        </Button>
      </div>
      <div className="mt-1 text-xs text-faint">Sent as the anthropic-workspace-id header. Changes apply at the agent’s next restart.</div>

      <div className="mt-3 text-xs text-dim" data-testid="sdk-status">Runner: {sdkStatusLine(st)}</div>
      {interrupted > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-warn">
          {interrupted} turn(s) failed or were cut off by a stop and are held: their tools may already have acted. They are not sent again by themselves, not even after you replace the key.
          <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void act('retry', () => api.sdkRetry(bot))}>Send again</Button>
        </div>
      )}
    </div>
  )
}
