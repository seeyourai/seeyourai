// A bot's Settings tab, below the picture and Stop / Restart / Remove (BotAdmin.tsx): Terminal, what it
// serves, Model & effort, how it is reached, and its .env as controls. Page: views/BotPage.tsx.

import { BotIcon, CheckIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { api, modelMix, modelNotes, money, relative, shortModel, type BotHarnessState, type BotModelInfo, type ConfigEntry, type RunsOnId } from '../api.ts'
import { agyModel } from '../run-label.ts'
import { botTerminalHref } from '../bot-tabs.ts'
import type { PreflightItem, PreflightResult } from '../../lib/harness/preflight-types.ts'
import { switchStatusLine, type HarnessSwitchStatus } from '../../lib/harness/switch-status.ts'
import { AGENT_SDK_HINT, agentSdkOptionLabel, CLAUDE_CODE_OPTION_LABEL } from '../harness-choices.ts'
import { choicesFor, choicesKey, modelAfterSwitch, received, type Loaded } from '../model-choices-state.ts'
import { sameOllamaModel } from '../../lib/harness/ollama-models.ts'
import { usePoll } from '../hooks.ts'
import { bytes as sizeText } from '../format.ts'
import { friendlyModel } from '../../lib/claude/model-name.ts'
import { expandHomePath, shortenHomePath } from '../../lib/core/home-path.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { ChannelChips, LinksSection } from './bot-badges.tsx'
import { BOOL_FLAGS, buildBotCmd, EFFORT_CHOICES, KNOWN_CHANNELS, parseBotCmd } from '../botcmd.ts'
import { isTelegramChannel, OWN_TELEGRAM_CHANNEL } from '../../lib/bot/channel-flags.ts'
import { BillingPanel } from './BillingPanel.tsx'
import { ProviderPanel } from './ProviderPanel.tsx'
import { TelegramPanel } from './TelegramPanel.tsx'
import { SdkPanel } from './SdkPanel.tsx'
import { SleepPanel } from './SleepPanel.tsx'
import { HeartbeatPanel } from './HeartbeatPanel.tsx'
import { NotePickerPanel } from './NotePickerPanel.tsx'
import { SoulPanel } from './SoulPanel.tsx'
import { IdleClearPanel } from './IdleClearPanel.tsx'
import { PermissionModePanel } from './PermissionModePanel.tsx'
import { ActsOnItsOwnPanel, ACTS_KEY } from './ActsOnItsOwnPanel.tsx'
import { Link } from './bot-parts.tsx'
import { HelpersSheet } from './HelpersSheet.tsx'
import { agentWrittenText, SOURCE_LABEL, usageText } from '../../lib/bot/skill-source-types.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'
import { Input } from './ui/input.tsx'
import { Label } from './ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { Separator } from './ui/separator.tsx'
import { Switch } from './ui/switch.tsx'

const BOX = 'mb-3 gap-0 p-3'
const MONO = 'font-mono text-xs'
const NOTE = 'text-xs text-faint'
const TOUCH = 'max-desk:min-h-11 pointer-coarse:min-h-11'

// One row of a bot's .env. A masked secret can't be edited until it is revealed.
export function ConfigRow({ entry, userHome, busy, onSave, onRemove }: {
  entry: ConfigEntry
  userHome?: string
  busy: boolean
  onSave: (value: string) => void
  onRemove: () => void
}) {
  const displayValue = mapConfigPaths(entry.key, entry.value, path => shortenHomePath(path, userHome))
  const [val, setVal] = useState(displayValue)
  const [edited, setEdited] = useState(false)
  useEffect(() => { setVal(displayValue); setEdited(false) }, [displayValue, entry.value, entry.masked])
  const save = () => {
    // Keep the stored spelling when a path was shortened just for this input.
    const originalPaths = entry.key === 'EXTRA_PATH' ? entry.value.split(':') : [entry.value]
    onSave(userHome && displayValue !== entry.value
      ? mapConfigPaths(entry.key, val, path => originalPaths.includes(path) ? path : expandHomePath(path, userHome))
      : val)
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
      <div className={`${MONO} flex min-w-0 items-center gap-1.5 break-all max-desk:basis-full desk:w-56 desk:flex-none`}>
        {entry.key}{entry.secret && <Badge variant="outline">secret</Badge>}
      </div>
      <Input
        aria-label={entry.key}
        className="min-w-0 flex-1 basis-40 max-desk:h-11"
        value={val}
        placeholder={entry.masked ? '••••• — Reveal to edit' : ''}
        disabled={entry.masked}
        onChange={e => { setVal(e.target.value); setEdited(true) }}
      />
      <Button disabled={!edited || busy || entry.masked} onClick={save}>{busy ? '…' : 'Save'}</Button>
      <Button variant="outline" disabled={busy} onClick={onRemove} title="remove key" aria-label={`Remove ${entry.key}`}><XIcon aria-hidden /></Button>
    </div>
  )
}

function mapConfigPaths(key: string, value: string, map: (path: string) => string): string {
  return key === 'EXTRA_PATH' ? value.split(':').map(map).join(':') : map(value)
}

// BOT_CMD as controls: an effort dropdown (the model has its own, ModelPanel), switches for known flags, and an "advanced" field
// for everything else, so nothing is dropped. Unset effort inherits the default; the model it carries is kept as it is.
const EFFORT_OPTIONS: { value: string; label: string }[] = [{ value: '', label: 'Default (no --effort)' }, ...EFFORT_CHOICES]
// Radix Select has no empty value, so "unset" is this word on the way in and out.
const UNSET = '__unset__'

export function Choice({ label, value, options, onChange, disabled }: { label: string; value: string; options: { value: string; label: string; disabled?: boolean }[]; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label>{label}</Label>
      <Select value={value || UNSET} disabled={disabled} onValueChange={v => onChange(v === UNSET ? '' : v)}>
        <SelectTrigger aria-label={label} className="w-full max-w-full min-w-0 sm:w-auto sm:min-w-56 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(o => <SelectItem key={o.value || UNSET} value={o.value || UNSET} disabled={o.disabled} className={TOUCH}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

function Toggle({ id, checked, onChange, children }: { id: string; checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="flex-wrap gap-x-1.5 text-sm font-normal">{children}</Label>
    </div>
  )
}

function BotCmdEditor({ value, busy, onSave, ollama, agy }: { value: string; busy: boolean; onSave: (v: string) => void; ollama?: boolean; agy?: 'antigravity' | 'grok' | 'codex' | null }) {
  const [base, setBase] = useState('claude')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [flags, setFlags] = useState<Set<string>>(new Set())
  const [chans, setChans] = useState<Set<string>>(new Set())
  const [otherChans, setOtherChans] = useState('')
  const [rest, setRest] = useState('')
  // How it answers permission prompts: kept as it is; the Permissions panel changes it.
  const [permission, setPermission] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    const p = parseBotCmd(value)
    setPermission(p.permission)
    const knownSpecs = new Set(KNOWN_CHANNELS.map(c => c.spec))
    setBase(p.base); setModel(p.model); setEffort(p.effort); setFlags(p.flags)
    const known = (c: string) => knownSpecs.has(c) || isTelegramChannel(c)
    setChans(new Set(p.channels.filter(known)))
    setOtherChans(p.channels.filter(c => !known(c)).join(' '))
    setRest(p.rest.join(' ')); setDirty(false)
  }, [value])

  // Known channels first in canonical order, then anything unrecognized verbatim —
  // so an unusual channel spec survives a round-trip through this editor untouched.
  const channelsFor = (spec: string) => spec === OWN_TELEGRAM_CHANNEL
    ? [...chans].filter(isTelegramChannel)
    : chans.has(spec) ? [spec] : []
  const allChannels = [
    ...KNOWN_CHANNELS.flatMap(c => channelsFor(c.spec)),
    ...otherChans.trim().split(/\s+/).filter(Boolean),
  ]
  const built = buildBotCmd(base, model, flags, allChannels, rest.trim() ? rest.trim().split(/\s+/) : [], effort, permission)
  const toggleFlag = (flag: string, on: boolean) => {
    setFlags(prev => { const n = new Set(prev); if (on) n.add(flag); else n.delete(flag); return n })
    setDirty(true)
  }
  const toggleChan = (spec: string, on: boolean) => {
    const remove = channelsFor(spec)
    setChans(prev => on ? new Set([...prev, spec]) : new Set([...prev].filter(c => !remove.includes(c))))
    setDirty(true)
  }
  const effortOpts = EFFORT_OPTIONS.some(o => o.value === effort)
    ? EFFORT_OPTIONS
    : [...EFFORT_OPTIONS, { value: effort, label: `${effort} (current)` }]

  return (
    <Card className="mb-3 gap-2.5 p-3">
      <div className={MONO}>BOT_CMD <span className={NOTE}>launch command</span></div>
      {ollama && (
        <div className="text-xs text-warn">
          This agent runs on Ollama: its model is chosen above, and channels and --remote-control do nothing.
        </div>
      )}
      {agy === 'grok' ? (
        <div className={NOTE}>This agent runs on Grok Build: its launch command is set in its .env (BOT_CMD), and its model is chosen in Model above.</div>
      ) : agy === 'codex' ? (
        <div className={NOTE}>This agent runs on Codex: its launch command is set in its .env (BOT_CMD), and its model is chosen in Model above.</div>
      ) : agy ? (
        <div className={NOTE}>This agent runs on Antigravity: its model is chosen in Model &amp; effort above.</div>
      ) : (<>
      <div className="flex flex-wrap gap-x-3 gap-y-2.5">
        <Choice label="Effort" value={effort} options={effortOpts} onChange={v => { setEffort(v); setDirty(true) }} />
      </div>
      <div className={NOTE}>
        The model is chosen in Model &amp; effort above. Effort is how much thinking each turn spends — the other half of cost, alongside the model.
        Unset inherits the session default. Lower it for agents that mostly tick; leave it high where the agent judges work or debugs failures.
      </div>
      </>)}
      <div className="flex flex-wrap gap-x-4">
        {BOOL_FLAGS.map(f => (
          <Toggle key={f.flag} id={`flag-${f.flag}`} checked={flags.has(f.flag)} onChange={on => toggleFlag(f.flag, on)}>
            <span className={MONO}>{f.label}</span>
          </Toggle>
        ))}
      </div>
      <Separator />
      <div className="flex flex-col gap-1">
        <div className="text-sm text-muted-foreground">
          Channels <span className={NOTE}>how this agent RECEIVES messages — unchecking one makes it deaf there</span>
        </div>
        <div className="flex flex-wrap gap-x-4">
          {KNOWN_CHANNELS.map(c => (
            <Toggle key={c.spec} id={`chan-${c.spec}`} checked={channelsFor(c.spec).length > 0} onChange={on => toggleChan(c.spec, on)}>
              <span className={MONO}>{c.label}</span>
              <span className={NOTE}>{c.hint}</span>
            </Toggle>
          ))}
        </div>
        {!ollama && allChannels.length === 0 && (
          <div className="text-xs text-warn">
            No channels selected — this agent will start, report healthy, and be unreachable on every surface.
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="botcmd-other">Other channels <span className={NOTE}>space-separated, for anything unusual</span></Label>
        <Input id="botcmd-other" className="max-desk:h-11" value={otherChans} onChange={e => { setOtherChans(e.target.value); setDirty(true) }} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="botcmd-rest">Advanced <span className={NOTE}>any other flags — edited verbatim</span></Label>
        <Input id="botcmd-rest" className="max-desk:h-11" value={rest} onChange={e => { setRest(e.target.value); setDirty(true) }} />
      </div>
      <div className={`${MONO} break-all text-faint`}>{built}</div>
      <Button className="self-start" disabled={!dirty || busy} onClick={() => { onSave(built); setDirty(false) }}>
        {busy ? '…' : 'Save BOT_CMD'}
      </Button>
    </Card>
  )
}

// Config keys grouped into labeled sections so it's clear what each relates to.
// First matching group wins; anything unmatched falls into "Other".
const TELEMETRY_GROUP = 'Telemetry / OpenTelemetry'
// Shown even with no TELEGRAM_* keys, so a bot without Telegram can be given it.
const TELEGRAM_GROUP = 'Telegram'
const TELEGRAM_TOKEN = 'TELEGRAM_BOT_TOKEN'
const CONFIG_GROUPS: { title: string; match: (k: string) => boolean }[] = [
  { title: 'Launch command', match: k => k === 'BOT_CMD' },
  { title: 'Model provider', match: k => k.startsWith('BOT_PROVIDER') || k === 'BOT_CLAUDE_CONFIG_DIR' },
  { title: 'Identity & paths', match: k => ['BOT_DIR', 'SEEYOURAI_DIR', 'TMUX_SESSION', 'BOT_REPO', 'BRANCH', 'EXTRA_PATH', 'BOT_NAME', 'BOT_EMOJI', 'BOT_DISPLAY_NAME', 'BOT_DESCRIPTION'].includes(k) },
  { title: TELEGRAM_GROUP, match: k => k.startsWith('TELEGRAM_') },
  { title: TELEMETRY_GROUP, match: k => k === 'CLAUDE_CODE_ENABLE_TELEMETRY' || k.startsWith('OTEL_') },
  { title: 'Sync & updates', match: k => ['GIT_SYNC', 'SEEYOURAI_AUTO_UPDATE', 'SEEYOURAI_VERSION', 'NOTIFY_CMD'].includes(k) },
]
function groupConfig(entries: ConfigEntry[]): { title: string; items: ConfigEntry[] }[] {
  const order = [...CONFIG_GROUPS.map(g => g.title), 'Other']
  const map = new Map<string, ConfigEntry[]>()
  for (const e of entries) {
    const t = CONFIG_GROUPS.find(g => g.match(e.key))?.title ?? 'Other'
    if (!map.has(t)) map.set(t, [])
    map.get(t)!.push(e)
  }
  return order.filter(t => map.has(t) || t === TELEGRAM_GROUP).map(t => ({ title: t, items: map.get(t) ?? [] }))
}

const GROUP_TITLE = 'mb-1.5 text-xs font-semibold text-dim'

// Which model and effort this bot runs. The model is read off its newest turn (so it is what ran,
// whatever /model said); the effort is only what is configured, since Claude does not record it.
export function ModelEffortPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.botModel(bot), 30_000, [bot])
  const m = state.data?.bot === bot ? state.data : null
  if (!m) return null
  const row = (label: string, value: ReactNode, note?: string) => (
    <div className="mb-1 flex flex-wrap items-baseline gap-2">
      <span className="min-w-[110px] text-faint">{label}</span>
      <span>{value}</span>
      {note && <span className={NOTE}>{note}</span>}
    </div>
  )
  return <ModelPanel bot={bot} m={m} row={row} />
}

// The model chooser, one for every tool: Claude Code's aliases, `agy models` or `grok models`
// (read once when the page opens; no model call), saved as the tool's model flag in its launch
// command, which applies when it restarts. "System default" takes the flag out. If the tool cannot
// be run here, the list holds its current model only and says why.
const TOOLS = {
  'claude-code': { name: 'Claude Code', title: 'Model & effort', none: 'System default (no --model)', show: (id: string) => friendlyModel(id) },
  // Runs on an API key with its own model setting (Agent SDK panel), so no model list here.
  'claude-agent-sdk': { name: 'Agent SDK', title: 'Runs on', none: null, show: (id: string) => id },
  antigravity: { name: 'agy', title: 'Model & effort', none: 'System default (agy chooses)', show: (id: string) => agyModel(id).model || id },
  grok: { name: 'Grok Build', title: 'Model', none: 'System default (no -m)', show: (id: string) => id },
  codex: { name: 'Codex', title: 'Model & effort', none: 'System default (no -m)', show: (id: string) => id },
  // A bot on Ollama has no default: launch needs a model.
  ollama: { name: 'Ollama', title: 'Model', none: null, show: (id: string) => id },
  // Set by hand (BOT_HARNESS=pi): shown, never a switch target.
  pi: { name: 'Pi (experimental)', title: 'Model', none: null, show: (id: string) => id },
} as const

/** The checklist before a switch: one line each, with an icon that is not only a colour. `items` null while the checks run. */
export function PreflightList({ label, items, error }: { label: string; items: PreflightItem[] | null; error?: string }) {
  return (
    <div className="mt-2 text-xs" data-testid="preflight">
      <b>Before switching to {label}:</b>
      {!items && !error && <div className={NOTE}>Checking…</div>}
      {error && <div className="text-warn">Could not run the checks ({error}).</div>}
      <ul className="m-0 list-none pl-0">{(items ?? []).map(i => (
        <li key={i.key} data-level={i.level} className={i.level === 'block' ? 'text-destructive' : i.level === 'warn' ? 'text-warn' : 'text-faint'}>
          {i.level === 'ok' ? <CheckIcon aria-hidden className="inline size-3.5 align-[-2px] text-ok" /> : i.level === 'warn' ? <TriangleAlertIcon aria-hidden className="inline size-3.5 align-[-2px] text-warn" /> : <XIcon aria-hidden className="inline size-3.5 align-[-2px] text-err" />} <span className="sr-only">{i.level}: </span>{i.text}{i.fix && <span className={NOTE}> {i.fix}</span>}
        </li>
      ))}</ul>
    </div>
  )
}

export function ModelPanel({ bot, m, row }: { bot: string; m: BotModelInfo; row: (label: string, value: ReactNode, note?: string) => ReactNode }) {
  const started: RunsOnId = m.provider ? 'ollama' : (m.harness ?? 'claude-code')
  const [current, setCurrent] = useState<RunsOnId>(started)
  const [target, setTarget] = useState<RunsOnId>(started)
  const [hs, setHs] = useState<BotHarnessState | null>(null)
  const switching = target !== current
  const tool = TOOLS[target]
  type Choices = NonNullable<BotModelInfo['choices']>
  // One list per harness, each stored with the key it was asked for (model-choices-state.ts): a late answer for a
  // harness or "current" that is no longer true is never read.
  const [lists, setLists] = useState<Record<string, Loaded<Choices>>>({})
  const key = choicesKey(target, current)
  // undefined while the list for the harness picked now is not in yet; never another harness's list.
  const answer = choicesFor(lists[key] ?? null, key)
  const loading = answer === undefined
  const choices = loading ? null : answer
  const [pick, setPick] = useState(m.configured ?? '')
  const [saved, setSaved] = useState(m.configured ?? '')
  const [savedEffort, setSavedEffort] = useState(started === 'codex' ? m.effort.level : '')
  const [effort, setEffort] = useState(savedEffort)
  const [busy, setBusy] = useState(false)
  const [restartDue, setRestartDue] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // After Switch & restart: is it coming up, or was it switched back (and why)? Asked while it is in progress, once on opening.
  const [sw, setSw] = useState<HarnessSwitchStatus | null>(null)
  const [watchSwitch, setWatchSwitch] = useState(false)
  useEffect(() => {
    let live = true
    const read = () => api.botHarnessSwitch(bot).then(r => { if (live) { setSw(r); setWatchSwitch(r.status === 'starting' || r.status === 'working') } }, () => {})
    void read()
    const t = watchSwitch ? setInterval(() => { void read() }, 5000) : undefined
    return () => { live = false; if (t) clearInterval(t) }
  }, [bot, watchSwitch])
  // Which tools this computer has: only an owner with full access is told (the switch needs it too).
  useEffect(() => {
    let live = true
    const read = () => api.botHarness(bot).then(r => { if (live) setHs(r) }, () => { if (live) setHs(null) })
    void read()
    // A key saved in the Agent SDK panel below makes the Agent SDK choosable: re-read now and then.
    const t = setInterval(() => { void read() }, 10_000)
    return () => { live = false; clearInterval(t) }
  }, [bot, current])
  // The harnesses that go in the dropdown: every one this computer has (and the current one, always).
  const offered = (hs?.harnesses ?? []).filter(h => h.available || h.id === current).map(h => h.id)
  const askFor = [...new Set([current, target, ...offered])].filter(id => id !== 'claude-agent-sdk').join(',')
  useEffect(() => {
    let live = true
    for (const id of askFor.split(',') as RunsOnId[]) {
      const mine = choicesKey(id, current)
      const ask = id === current ? api.botModelChoices(bot, true) : api.botModelChoicesFor(bot, id)
      const put = (c: Choices | null) => { if (live) setLists(l => ({ ...l, [mine]: received(mine, c) })) }
      ask.then(r => put(r.choices ?? null), e => { put(null); if (live && id === target) setErr(e instanceof Error ? e.message : String(e)) })
    }
    return () => { live = false }
  }, [bot, askFor, current]) // eslint-disable-line react-hooks/exhaustive-deps
  const [pf, setPf] = useState<{ key: string; result: PreflightResult | null; error?: string } | null>(null)
  const pfKey = `${bot}|${target}|${pick}`
  useEffect(() => {
    if (target === current) return
    let live = true
    api.botPreflight(bot, target, pick).then(r => { if (live) setPf({ key: pfKey, result: r }) }, e => { if (live) setPf({ key: pfKey, result: null, error: e instanceof Error ? e.message : String(e) }) })
    return () => { live = false }
  }, [bot, target, current, pick]) // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (id: RunsOnId) => {
    setTarget(id); setErr(null); setTrustBox(false)
    setPick(modelAfterSwitch(id, current, saved))
    setEffort(id === 'codex' && id === current ? savedEffort : '')
  }
  const listed = choices?.models ?? []
  const levels = listed.find(c => c.id === pick)?.efforts ?? []
  const effortOptions = [{ value: '', label: 'System default' }, ...levels.map(value => ({ value, label: value }))]
  if (effort && !levels.includes(effort)) effortOptions.push({ value: effort, label: `${effort} (current)` })
  const same = (a: string, b: string) => (target === 'ollama' ? sameOllamaModel(a, b) : a === b)
  const SEP = '|'
  // The one dropdown: "harness · model", every model of every tool this computer has.
  const entries: { value: string; label: string; disabled?: boolean }[] = []
  for (const h of hs ? offered : [current]) {
    if (h === 'claude-agent-sdk') {
      entries.push({ value: `${h}${SEP}`, label: agentSdkOptionLabel() })
      continue
    }
    const t = TOOLS[h]
    const name = h === 'claude-code' ? CLAUDE_CODE_OPTION_LABEL : (hs?.harnesses.find(x => x.id === h)?.label ?? t.name)
    const list = choicesFor(lists[choicesKey(h, current)] ?? null, choicesKey(h, current))
    if (list === undefined) { entries.push({ value: `${h}${SEP}`, label: `${name} · Loading models…`, disabled: h !== target }); continue }
    const models = list?.models ?? []
    const mine: { value: string; label: string }[] = [...(t.none === null ? [] : [{ value: '', label: t.none }]), ...models.map(c => ({ value: c.id, label: c.label }))]
    const known = h === target ? [pick] : h === current ? [m.configured, m.observed?.model] : []
    for (const id of known) if (id && !mine.some(o => (h === 'ollama' ? sameOllamaModel(o.value, id) : o.value === id))) mine.push({ value: id, label: `${t.show(id)} (current)` })
    for (const o of mine) entries.push({ value: `${h}${SEP}${o.value}`, label: `${name} · ${o.label}` })
  }
  const shown = entries.find(e => e.value.startsWith(`${target}${SEP}`) && same(e.value.slice(target.length + 1), pick))?.value ?? `${target}${SEP}${pick}`
  const unavailable = (hs?.harnesses ?? []).filter(h => !h.available && h.id !== current)
  const checked = pf?.key === pfKey && pf.result !== null
  const pfError = pf?.key === pfKey ? pf.error : undefined
  const blocked = switching && checked && pf!.result!.blocked
  // The folder is not trusted yet by a tool that can be told here: the owner's one tick writes it before the restart.
  const trustMissing = switching && checked && (target === 'antigravity' || target === 'codex' || target === 'grok') && pf!.result!.items.some(i => i.key === 'trust' && i.level !== 'ok')
  const [trustBox, setTrustBox] = useState(false)
  const label = (id: RunsOnId) => hs?.harnesses.find(h => h.id === id)?.label ?? TOOLS[id].name
  const save = async () => {
    setBusy(true); setErr(null)
    try {
      if (switching) {
        if (!window.confirm(`Switch "${bot}" to ${label(target)}${trustMissing && trustBox ? ` and trust its folder in ${label(target)}` : ''}, and restart it now? This interrupts its work.`)) return
        const r = await api.setBotHarness(bot, target, pick, target === 'codex' && (!effort || levels.includes(effort)) ? effort : undefined, { trust: trustMissing && trustBox, restart: true })
        setCurrent(target); setSaved(r.model ?? ''); setPick(r.model ?? '')
        if (r.restartError) setErr(`Switched, but it did not restart: ${r.restartError}`)
        if (r.restarted) { setWatchSwitch(true); setSw({ status: 'starting', to: target, deadline: 0 }); setRestartDue(false); setSavedEffort(target === 'codex' ? effort : ''); return }
      } else {
        const r = await api.setBotModel(bot, pick, target === 'codex' && effort !== savedEffort ? effort : undefined); setSaved(r.configured ?? '')
      }
      setSavedEffort(target === 'codex' ? effort : '')
      setRestartDue(true)
    }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const restart = async () => {
    if (!window.confirm(`Restart "${bot}" to apply config changes? This interrupts its work.`)) return
    setBusy(true); setErr(null)
    try { const r = await api.restartBot(bot); if (r.ok) setRestartDue(false); else setErr('restart failed') }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return (
    <Card className={BOX}>
      <div className={`${MONO} mb-2`} id={tool.title === 'Runs on' ? `runs-on-${bot}` : undefined}>{tool.title}</div>
      {m.observed
        ? row('Running on', <><b title={m.observed.model}>{TOOLS[started].show(m.observed.model)}</b> <span className={`${NOTE} whitespace-nowrap`}>{m.observed.model}</span></>, `last seen ${relative(m.observed.at)}`)
        : <div className={`${NOTE} mb-1`}>Running on: not seen yet</div>}
      {current === 'claude-code' && !switching && row('Effort', <b>{m.effort.level}</b>, m.effort.source)}
      <div className="mt-1 flex flex-wrap items-end gap-2">
        <div data-testid="runs-on" className="min-w-0">
          <Choice label="Runs on" value={shown} options={entries} disabled={busy} onChange={v => {
            const at = v.indexOf(SEP)
            const id = v.slice(0, at) as RunsOnId
            const model = v.slice(at + 1)
            if (id !== target) choose(id)
            setPick(model)
            if (id === 'codex' && !(choicesFor(lists[choicesKey('codex', current)] ?? null, choicesKey('codex', current))?.models.find(c => c.id === model)?.efforts?.includes(effort))) setEffort('')
          }} />
        </div>
        {target === 'codex' && <Choice label="Reasoning effort" value={effort} options={effortOptions} onChange={setEffort} />}
        {(switching || target !== 'claude-agent-sdk') && <Button disabled={busy || (loading && target !== 'claude-agent-sdk') || blocked || (switching && !checked) || (!switching && same(pick, saved) && (target !== 'codex' || effort === savedEffort)) || (!pick && tool.none === null && target !== 'claude-agent-sdk')} onClick={save}>{busy ? '…' : switching ? 'Switch & restart' : 'Save'}</Button>}
      </div>
      {target === 'claude-agent-sdk' && <div className={`${NOTE} mt-1`} data-testid="runs-on-sdk-hint">{AGENT_SDK_HINT}</div>}
      {unavailable.length > 0 && <div className={`${NOTE} mt-1`}>Not on this computer: {unavailable.map(h => `${h.id === 'claude-agent-sdk' ? agentSdkOptionLabel() : h.label} (${h.reason ?? 'not available'})`).join('; ')}</div>}
      {trustMissing && <label className={`${NOTE} mt-1.5 flex items-center gap-2`}><input type="checkbox" data-testid="trust-folder" checked={trustBox} disabled={busy} onChange={e => setTrustBox(e.target.checked)} />Trust this folder in {label(target)}</label>}
      {switching && <PreflightList label={label(target)} items={pf?.key === pfKey ? pf.result?.items ?? null : null} error={pfError} />}
      {switching && <div className={`${NOTE} mt-1.5`}>{target === 'ollama' ? 'Web chat and schedules keep working.' : target === 'claude-code' ? 'Every channel works again.' : 'Web chat, Talk, mail and schedules keep working.'} Switching back later restores the model it had here.</div>}
      {err && <ErrorBox error={err} />}
      {switchStatusLine(sw) && <div data-testid="switch-status" role="status" className={`${sw?.status === 'switched-back' ? 'text-warn' : NOTE} mt-1.5 text-sm`}>{switchStatusLine(sw)}</div>}
      {restartDue && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="text-sm text-warn">Saved to disk: restart to apply.</span>
          <Button variant="destructive" disabled={busy} onClick={restart}>Restart to apply</Button>
        </div>
      )}
      <div className={`${NOTE} mt-1.5`}>
        {loading && target !== 'claude-agent-sdk' ? `Asking ${tool.name} which models it has…` : choices?.error && !listed.length && target !== 'claude-agent-sdk' ? `${tool.name} could not list its models here (${choices.error}).` : switching ? '' : 'Takes effect at the next restart.'}
        {target === 'grok' && ' Third-party models inside Grok Build are billed separately.'}
        {target === 'antigravity' && ' The effort is part of each model.'}
        {target === 'claude-code' && ' Claude does not record effort, so that is the configured setting, unless changed in the session with /effort.'}
      </div>
    </Card>
  )
}

// The bot's .env. Secrets are masked behind Reveal. Edits reach disk at once but take effect
// on restart, so the panel says so.
// Skills: the library in the brain, one switch each for this bot, and what the bot has of its own
// or from the install, read-only. A change applies when the bot next starts.
export function BotSkillsPanel({ bot, userHome }: { bot: string; userHome?: string }) {
  const lib = usePoll(() => api.botSkills(bot), 0, [bot])
  const inv = usePoll(() => api.inventory(bot), 0, [bot])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const flip = async (skill: string, on: boolean) => {
    setBusy(skill); setErr(null)
    try { await api.setBotSkill(bot, skill, on); setChanged(true); lib.reload() }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }
  const library = lib.data?.library ?? []
  const names = new Set(library.map(s => s.name))
  const others = (inv.data?.skills ?? []).filter(s => !names.has(s.name))
  return (
    <Card className={BOX} data-testid="bot-skills">
      <div className="mb-1 text-sm font-semibold">Skills</div>
      {lib.error && <ErrorBox error={lib.error} />}
      {err && <ErrorBox error={err} />}
      {lib.data && !library.length && <div className={NOTE}>No skills in your library yet. Add one as <span className={MONO}>{shortenHomePath(lib.data.dir, userHome)}/&lt;name&gt;/SKILL.md</span>, then switch it on here.</div>}
      {library.map(s => (
        <div key={s.name} className="flex min-h-11 items-start gap-2 py-1">
          <Switch id={`skill-${s.name}`} checked={s.on} disabled={busy === s.name} onCheckedChange={on => void flip(s.name, on)} className="mt-1" />
          <Label htmlFor={`skill-${s.name}`} className="min-w-0 flex-col items-start gap-0 text-sm font-normal">
            <span className={MONO}>{s.name}</span>
            {s.description && <span className={NOTE}>{s.description}</span>}
          </Label>
        </div>
      ))}
      {changed && <div className={`${NOTE} mt-1`}>Saved. {lib.data?.applies ?? 'Applies when the agent next starts.'}</div>}
      {others.length > 0 && (
        <>
          <Separator className="my-2" />
          <div className={`${NOTE} mb-1`}>Skills this agent already has: its own, the install's and plugins' (read-only)</div>
          {others.map(s => (
            <div key={s.name} className="flex flex-wrap items-center gap-x-2 py-0.5">
              <span className={MONO}>{s.name}</span>
              <Badge variant="outline">{s.source === 'project' ? 'in this agent' : s.source === 'plugin' ? 'plugin' : 'all agents'}</Badge>
              {s.description && <span className={`${NOTE} basis-full`}>{s.description}</span>}
            </div>
          ))}
        </>
      )}
    </Card>
  )
}

/** Read-only: every skill this agent will load, grouped by where it comes from, with clashes and the claude.ai sync settings. */
export function SkillSourcesPanel({ bot }: { bot: string }) {
  const st = usePoll(() => api.skillSources(bot), 0, [bot])
  const r = st.data
  if (st.error && !r) return <ErrorBox error={st.error} />
  if (!r) return null
  return (
    <Card className={BOX} data-testid="skill-sources">
      <div className="mb-1 text-sm font-semibold">Where this agent's skills come from</div>
      {r.sync && (
        <div className={NOTE} data-testid="skill-sync">
          Synced from your claude.ai account: skills {r.sync.skills}, plugins {r.sync.plugins}.
        </div>
      )}
      {r.read.map(src => {
        const list = r.skills.filter(s => s.source === src)
        return (
          <div key={src} className="mt-2" data-testid={`skill-source-${src}`}>
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span>{SOURCE_LABEL[src]}</span><Badge variant="outline">{list.length}</Badge>
            </div>
            {list.length === 0 && <div className={NOTE}>None.</div>}
            {list.map(s => (
              <div key={s.path} className="flex flex-wrap items-center gap-x-2 py-0.5">
                <span className={`${MONO} ${s.wins ? '' : 'line-through'}`}>{s.name}</span>
                {s.via && <Badge variant="outline">{s.via}</Badge>}
                {s.agentWritten && <Badge variant="secondary" data-testid="skill-agent-written" title={agentWrittenText(s)}>agent-written</Badge>}
                {!s.wins && <Badge variant="secondary">the {s.shadowedBy} copy wins</Badge>}
                {s.description && <span className={`${NOTE} basis-full`}>{s.description}</span>}
                {usageText(s, !!r.usage?.tracked, Date.now()) && <span className={`${NOTE} basis-full`} data-testid="skill-usage">{usageText(s, true, Date.now())}</span>}
              </div>
            ))}
          </div>
        )
      })}
      {r.errors.map((e, i) => <ErrorBox key={i} error={e} />)}
    </Card>
  )
}

/** One read-only line: how big the agent's working-files folder is (it is not in the brain). */
export function DataFolderLine({ bot }: { bot: string }) {
  const state = usePoll(() => api.botDataFolder(bot), 60_000, [bot])
  const d = state.data
  if (!d) return null
  return (
    <div className={`${NOTE} mb-2`} data-testid="data-folder-line">
      Working files: {d.bytes === 0 ? 'none yet' : `${d.partial ? 'at least ' : ''}${sizeText(d.bytes)}`} in {d.path}
    </div>
  )
}

export function BotConfigPanel({ bot, sdk, userHome }: { bot: string; sdk?: boolean; userHome?: string }) {
  const [entries, setEntries] = useState<ConfigEntry[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [reveal, setReveal] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [newKey, setNewKey] = useState('')
  const [newVal, setNewVal] = useState('')
  // Bumped when a row below changes, so "Runs on" re-reads what it shows.
  const [edits, setEdits] = useState(0)

  const load = async (rev: boolean) => {
    setErr(null)
    try {
      const got = (await api.botConfig(bot, rev)).entries
      // BOT_EMOJI is opt-in and most bots won't have it — surface an empty row
      // anyway so the option is discoverable, instead of hiding behind "Add key".
      if (!got.some(e => e.key === 'BOT_EMOJI')) {
        got.push({ key: 'BOT_EMOJI', value: '', secret: false, masked: false })
      }
      setEntries(got)
    }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }
  useEffect(() => { void load(reveal) }, [bot, reveal])

  const save = async (key: string, value: string) => {
    setBusy(key); setErr(null)
    try { await api.setConfig(bot, key, value); setDirty(true); setEdits(n => n + 1) }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }
  const remove = async (key: string) => {
    if (!window.confirm(`Remove ${key} from ${bot}'s config?`)) return
    setBusy(key); setErr(null)
    try { await api.unsetConfig(bot, key); setDirty(true); setEdits(n => n + 1); await load(reveal) }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }
  const addNew = async () => {
    const k = newKey.trim()
    if (!k) return
    await save(k, newVal)
    setNewKey(''); setNewVal('')
    await load(reveal)
  }
  // The Telegram section saves its token through the same config write, and lets a failure
  // reach it, so it can say so next to the field.
  const changed = async () => { setDirty(true); setEdits(n => n + 1); await load(reveal) }
  const saveToken = async (value: string) => { await api.setConfig(bot, TELEGRAM_TOKEN, value); await changed() }
  const removeToken = async () => { await api.unsetConfig(bot, TELEGRAM_TOKEN); await changed() }
  const restart = async () => {
    if (!window.confirm(`Restart "${bot}" to apply config changes? This interrupts its work.`)) return
    setBusy('__restart'); setErr(null)
    try {
      const r = await api.restartBot(bot)
      if (r.ok) setDirty(false); else setErr('restart failed')
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(null) }
  }

  return (
    <Card className="mb-4.5 gap-0 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-base font-semibold">Config <span className={NOTE}>bots/{bot}.env</span></div>
        <div className="flex min-h-11 items-center gap-2">
          <Switch id="config-reveal" checked={reveal} onCheckedChange={setReveal} />
          <Label htmlFor="config-reveal" className="font-normal text-muted-foreground">Reveal secrets</Label>
        </div>
      </div>
      <DataFolderLine bot={bot} />
      {err && <ErrorBox error={err} />}
      {entries === null ? <Loading what="config" /> : (
        <div className="mt-2.5">
          <ProviderPanel bot={bot} edits={edits} onSaved={() => { setDirty(true); void load(reveal) }} />
          {sdk && <SdkPanel bot={bot} edits={edits} onChanged={() => setDirty(true)} />}
          <BillingPanel bot={bot} edits={edits} onSaved={() => { setDirty(true); void load(reveal) }} />
          <IdleClearPanel bot={bot} minutes={entries.find(e => e.key === 'IDLE_CLEAR_MINUTES')?.value ?? ''} tokens={entries.find(e => e.key === 'IDLE_COMPACT_TOKENS')?.value ?? ''}
            window={entries.find(e => e.key === 'CONTEXT_WINDOW_TOKENS')?.value ?? ''}
            claudeCode={!/^(claude-agent-sdk|sdk)$/i.test(entries.find(e => e.key === 'BOT_HARNESS')?.value.trim() ?? '') && !otherToolIn(entries) && !entries.find(e => e.key === 'BOT_PROVIDER')?.value.trim()}
            onSaved={() => void load(reveal)} />
          <SleepPanel bot={bot} minutes={entries.find(e => e.key === 'SLEEP_AFTER_MINUTES')?.value ?? ''} botCmd={entries.find(e => e.key === 'BOT_CMD')?.value ?? ''}
            onSaved={() => void load(reveal)} />
          <HeartbeatPanel bot={bot} value={entries.find(e => e.key === 'HEARTBEAT')?.value ?? ''} onSaved={() => void load(reveal)} />
          <NotePickerPanel bot={bot} onSaved={() => { setDirty(true); void load(reveal) }} />
          <SoulPanel bot={bot} />
          {shownGroups(entries).map(g => {
            const cmd = g.items.filter(e => e.key === 'BOT_CMD' && !e.masked)
            const telegram = g.title === TELEGRAM_GROUP
            const rows = g.items.filter(e => !(e.key === 'BOT_CMD' && !e.masked) && !(telegram && e.key === TELEGRAM_TOKEN))
            return (
              <div key={g.title} className="mb-4">
                <div className={GROUP_TITLE} data-config-group={g.title}>{g.title}</div>
                {g.title === TELEMETRY_GROUP && (
                  <div className="mb-2 text-xs text-warn">
                    Actually delivered via <code>.claude/settings.json</code> — editing these <code>.env</code> values alone won’t change what’s exported (the harness doesn’t forward arbitrary <code>.env</code> keys to the model process).
                  </div>
                )}
                {telegram && (
                  <TelegramPanel bot={bot} userHome={userHome} token={g.items.find(e => e.key === TELEGRAM_TOKEN)} edits={edits}
                    onSaveToken={saveToken} onRemoveToken={removeToken} onChanged={() => void changed()} />
                )}
                {g.title === 'Launch command' && <PermissionModePanel bot={bot} edits={edits} onChanged={() => void changed()} />}
                {g.title === 'Launch command' && entries.some(x => x.key === 'BOT_ROLE' && x.value.trim().toLowerCase() === 'maintainer') && (
                  <ActsOnItsOwnPanel bot={bot} on={(v => v === '' || ['on', 'yes', 'true', '1'].includes(v))((entries.find(x => x.key === ACTS_KEY)?.value ?? '').trim().toLowerCase())} onChanged={() => void load(reveal)} />
                )}
                {cmd.map(e => (
                  <BotCmdEditor key={e.key} value={e.value} ollama={entries.some(x => x.key === 'BOT_PROVIDER' && x.value !== '')} agy={otherToolIn(entries)} busy={busy === e.key} onSave={v => save(e.key, v)} />
                ))}
                {rows.map(e => (
                  <ConfigRow key={e.key} entry={e} userHome={userHome} busy={busy === e.key}
                    onSave={v => save(e.key, v)} onRemove={() => remove(e.key)} />
                ))}
              </div>
            )
          })}
          <div className={GROUP_TITLE}>Add key</div>
          <div className="flex flex-wrap items-center gap-2 py-1.5">
            <Input aria-label="New key" className="w-40 max-w-full max-desk:h-11" placeholder="NEW_KEY"
              value={newKey} onChange={e => setNewKey(e.target.value.toUpperCase())} />
            <Input aria-label="Value" className="min-w-0 flex-1 basis-40 max-desk:h-11" placeholder="value"
              value={newVal} onChange={e => setNewVal(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') void addNew() }} />
            <Button disabled={!newKey.trim() || busy === newKey.trim()} onClick={addNew}>Add</Button>
          </div>
        </div>
      )}
      {dirty && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-sm text-warn">Saved to disk: restart to apply.</span>
          <Button variant="destructive" disabled={busy === '__restart'} onClick={restart}>
            {busy === '__restart' ? 'Restarting…' : 'Restart to apply'}
          </Button>
        </div>
      )}
      <div className={`${NOTE} mt-2`}>
        By default no sign-in is needed on this machine or the tailnet, so anyone there can read and change this. Secret-named keys stay masked until “Reveal”.
      </div>
    </Card>
  )
}

/** Which other agent tool the .env's BOT_HARNESS names (lib/harness/harness.ts), if any. */
export function otherToolIn(entries: { key: string; value: string }[]): 'antigravity' | 'grok' | 'codex' | null {
  const v = entries.find(x => x.key === 'BOT_HARNESS')?.value.trim().toLowerCase() ?? ''
  return /^(antigravity|agy)$/.test(v) ? 'antigravity' : /^(grok|grok-build)$/.test(v) ? 'grok' : /^(codex|openai-codex)$/.test(v) ? 'codex' : null
}

/** The config groups Settings shows. Telegram reaches Claude Code bots only (through its channel
 *  plugin), so a grok or Antigravity bot gets no Telegram settings: turning it on would put a
 *  Claude plugin flag in a launch command that is not Claude's. */
export function shownGroups(entries: ConfigEntry[]) {
  const other = otherToolIn(entries)
  return groupConfig(entries).filter(g => !(other && g.title === TELEGRAM_GROUP))
}

/** How a Codex bot is reached: the same inbox and hooks/notify as Antigravity and Grok Build, through its project's `.codex/`. */
export function CodexReach({ channels }: { channels: string[] }) {
  return (
    <div data-testid="codex-reach">
      <div className="chips">{channels.map(c => <Badge key={c} variant="outline">{c}</Badge>)}</div>
      <div className="mt-2 text-xs">
        Reached through its seeyourai setup in .codex/: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach a Codex agent.
      </div>
    </div>
  )
}

/** How a Grok Build bot is reached: the same inbox and hooks as Antigravity's, through its project's `.grok/`. */
export function GrokReach({ channels }: { channels: string[] }) {
  return (
    <div data-testid="grok-reach">
      <div className="chips">{channels.map(c => <Badge key={c} variant="outline">{c}</Badge>)}</div>
      <div className="mt-2 text-xs">
        Reached through its seeyourai setup in .grok/: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach a Grok Build agent.
      </div>
    </div>
  )
}

/** How an Antigravity bot is reached: its plugin's channel servers drop each message in its inbox, and its hooks hand it over. Nothing in BOT_CMD. */
export function AgyReach({ channels }: { channels: string[] }) {
  return (
    <div data-testid="agy-reach">
      <div className="chips">{channels.map(c => <Badge key={c} variant="outline">{c}</Badge>)}</div>
      <div className="mt-2 text-xs">
        Reached through its seeyourai plugin: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach an Antigravity agent yet.
      </div>
    </div>
  )
}

// Is it actually on Telegram right now? Observed, from /api/fleet (local host only). Polled
// slowly: each read spawns a `ps`.
export function ChannelStatusPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.fleet(), 15_000, [bot])
  const me = state.data?.bots.find(b => b.bot === bot)
  if (!me) return null
  const states = me.channelStates ?? []
  const down = states.filter(c => c.health === 'not-connected')

  return (
    <Card className={BOX}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className={MONO}>Reachability <span className={NOTE}>observed, not declared</span></div>
        <div className="flex flex-wrap items-center gap-1.5">
          {/* `model` is only the --model flag BOT_CMD declares (almost never set, and stale the
              instant a `/model` switch happens in the REPL). observedModel is read off the live
              transcript's newest turn: shown as primary, with the declared flag when it disagrees. */}
          {me.harness === 'antigravity' ? (
            me.observedModel && <Badge variant="outline" className="font-mono" title={me.observedModel}>{agyModel(me.observedModel).model}</Badge>
          ) : me.harness === 'grok' || me.harness === 'codex' ? (
            me.observedModel && <Badge variant="outline" className="font-mono" title={me.observedModel}>{me.observedModel}</Badge>
          ) : me.observedModel ? (
            <Badge variant="outline" className="font-mono"
              title={`observed on last turn${me.observedModelAt ? ` · ${relative(me.observedModelAt)}` : ''}`}>
              {shortModel(me.observedModel)}
            </Badge>
          ) : (
            me.model && <Badge variant="outline" className="font-mono">{shortModel(me.model)}</Badge>
          )}
          {/* Unpinned / disagrees with the declared flag / how old the reading is. Inline, not just
              in the tooltip: there is no hover on a phone. */}
          {!me.harness && (() => {
            const notes = modelNotes(me.observedModel, me.model, me.observedModelAt)
            return notes.length ? (
              <span className={NOTE} title="how much to trust the model shown">({notes.join(' · ')})</span>
            ) : null
          })()}
          {/* Sub-agents run in-process and appear in no process table. Hidden when none. */}
          {!!me.activeAgents && (
            <HelpersSheet bot={me.bot} side="bottom" plain={<Badge variant="outline" title="sub-agents running in this session"><BotIcon aria-hidden />{me.activeAgents} agent{me.activeAgents === 1 ? '' : 's'}</Badge>}>
              <button type="button" className="cursor-pointer" aria-label="Show what the helpers are doing" data-testid="settings-helpers">
                <Badge variant="outline" title="sub-agents running in this session (tap to see what they are doing)"><BotIcon aria-hidden />{me.activeAgents} agent{me.activeAgents === 1 ? '' : 's'}</Badge>
              </button>
            </HelpersSheet>
          )}
          {me.effort && me.effort !== 'session-default' && (
            <Badge variant="outline" title="reasoning effort (--effort)">effort: {me.effort}</Badge>
          )}
        </div>
      </div>
      {/* The badge above is ONE model, whatever the last turn ran on. This is where today's money
          went, which for a bot that delegates is a different answer; 🤖 marks the share that ran
          in sub-agents. Same today-scoped numbers as the fleet card. */}
      {!!me.modelsToday?.length && (
        <div className={`${NOTE} mb-2 leading-[1.6]`}>
          today {money(me.costToday)} · {modelMix(me.modelsToday, 4).join(' · ')}
          {me.modelsToday.some(m => m.subMessages > 0) && (
            <span title="share of that model's spend that ran inside sub-agents"> · 🤖 = sub-agents</span>
          )}
        </div>
      )}
      {me.provider ? (
        <div className={me.typedWeb ? 'text-xs' : 'text-xs text-warn'}>
          {me.typedWeb
            ? 'Runs on a local model: web chat is typed into its session. No other channel works.'
            : 'Runs on a local model and its .mcp.json has no web server: nothing reaches it but schedules.'}
        </div>
      ) : me.harness === 'antigravity' ? (
        <AgyReach channels={me.channels} />
      ) : me.harness === 'grok' ? (
        <GrokReach channels={me.channels} />
      ) : me.harness === 'codex' ? (
        <CodexReach channels={me.channels} />
      ) : states.length === 0 ? (
        <div className="text-xs text-warn">
          No channels declared — this agent will start, report healthy, and be unreachable on every surface.
        </div>
      ) : (
        <>
          <ChannelChips states={states} declared={me.channels} delivery={me.delivery} running={me.running} />
          <div className="mt-2.5">
            {states.map(c => (
              <div key={c.spec} className="mb-0.75 text-xs">
                <span className={MONO}>{c.name}</span>{' '}
                <span className="text-faint">{c.detail}</span>
              </div>
            ))}
          </div>
          {down.length > 0 && (
            <div className="mt-2 text-xs text-destructive">
              Declared but not running: {down.map(c => c.name).join(', ')} — messages sent here are lost, not queued.
            </div>
          )}
        </>
      )}
    </Card>
  )
}

// What this bot is serving (links.json), probed and polled slowly.
export function BotLinksPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.links(bot, true), 30_000, [bot])
  if (!state.data) return null
  return <LinksSection data={state.data} />
}

// Chat is a tab now; the Terminal view, where commands are typed into the live session, is here.
export function TerminalLink({ bot }: { bot: string }) {
  return (
    <Card className="mb-4.5 flex-row flex-wrap items-center justify-between gap-3 p-4" data-testid="bot-terminal">
      <span className="text-sm text-muted-foreground">Type a command into {bot}'s live session.</span>
      <Button asChild variant="outline"><Link to={botTerminalHref(bot)}>Terminal</Link></Button>
    </Card>
  )
}
