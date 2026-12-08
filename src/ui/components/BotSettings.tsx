// A bot's Settings tab, below the picture and Stop / Restart / Remove (BotAdmin.tsx): Terminal, what it
// serves, Model & effort, how it is reached, and its .env as controls. Page: views/BotPage.tsx.

import { useEffect, useState, type ReactNode } from 'react'
import { api, modelMix, modelNotes, money, relative, shortModel, type BotModelInfo, type ConfigEntry } from '../api.ts'
import { agyModel } from '../run-label.ts'
import { usePoll } from '../hooks.ts'
import { friendlyModel } from '../../lib/claude/model-name.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { ChannelChips, LinksSection } from './bot-badges.tsx'
import { BOOL_FLAGS, buildBotCmd, EFFORT_CHOICES, KNOWN_CHANNELS, MODEL_CHOICES, parseBotCmd } from '../botcmd.ts'
import { AgyRunsOn, GrokRunsOn, ProviderPanel } from './ProviderPanel.tsx'
import { TelegramPanel } from './TelegramPanel.tsx'
import { PermissionModePanel } from './PermissionModePanel.tsx'
import { Link } from './bot-parts.tsx'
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
const NOTE = 'text-[11px] text-faint'
const TOUCH = 'max-desk:min-h-11 pointer-coarse:min-h-11'

// One row of a bot's .env. A masked secret can't be edited until it is revealed.
function ConfigRow({ entry, busy, onSave, onRemove }: {
  entry: ConfigEntry
  busy: boolean
  onSave: (value: string) => void
  onRemove: () => void
}) {
  const [val, setVal] = useState(entry.value)
  const [edited, setEdited] = useState(false)
  useEffect(() => { setVal(entry.value); setEdited(false) }, [entry.value, entry.masked])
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
      <Button disabled={!edited || busy || entry.masked} onClick={() => onSave(val)}>{busy ? '…' : 'Save'}</Button>
      <Button variant="outline" disabled={busy} onClick={onRemove} title="remove key" aria-label={`Remove ${entry.key}`}>✕</Button>
    </div>
  )
}

// BOT_CMD as controls: a model dropdown, switches for known flags, and an "advanced" field
// for everything else, so nothing is dropped. Unset model or effort inherits the default.
const MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Default (no --model) — inherits ~/.claude/settings.json' },
  ...MODEL_CHOICES,
]
const EFFORT_OPTIONS: { value: string; label: string }[] = [{ value: '', label: 'Default (no --effort)' }, ...EFFORT_CHOICES]
// Radix Select has no empty value, so "unset" is this word on the way in and out.
const UNSET = '__unset__'

function Choice({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label>{label}</Label>
      <Select value={value || UNSET} onValueChange={v => onChange(v === UNSET ? '' : v)}>
        <SelectTrigger aria-label={label} className="w-full max-w-full min-w-0 sm:w-auto sm:min-w-56 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(o => <SelectItem key={o.value || UNSET} value={o.value || UNSET} className={TOUCH}>{o.label}</SelectItem>)}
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

function BotCmdEditor({ value, busy, onSave, ollama, agy }: { value: string; busy: boolean; onSave: (v: string) => void; ollama?: boolean; agy?: 'antigravity' | 'grok' | null }) {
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
    setChans(new Set(p.channels.filter(c => knownSpecs.has(c))))
    setOtherChans(p.channels.filter(c => !knownSpecs.has(c)).join(' '))
    setRest(p.rest.join(' ')); setDirty(false)
  }, [value])

  // Known channels first in canonical order, then anything unrecognized verbatim —
  // so an unusual channel spec survives a round-trip through this editor untouched.
  const allChannels = [
    ...KNOWN_CHANNELS.filter(c => chans.has(c.spec)).map(c => c.spec),
    ...otherChans.trim().split(/\s+/).filter(Boolean),
  ]
  const built = buildBotCmd(base, model, flags, allChannels, rest.trim() ? rest.trim().split(/\s+/) : [], effort, permission)
  const toggleFlag = (flag: string, on: boolean) => {
    setFlags(prev => { const n = new Set(prev); if (on) n.add(flag); else n.delete(flag); return n })
    setDirty(true)
  }
  const toggleChan = (spec: string, on: boolean) => {
    setChans(prev => { const n = new Set(prev); if (on) n.add(spec); else n.delete(spec); return n })
    setDirty(true)
  }
  const modelOpts = MODEL_OPTIONS.some(o => o.value === model)
    ? MODEL_OPTIONS
    : [...MODEL_OPTIONS, { value: model, label: `${shortModel(model)} (current)` }]
  const effortOpts = EFFORT_OPTIONS.some(o => o.value === effort)
    ? EFFORT_OPTIONS
    : [...EFFORT_OPTIONS, { value: effort, label: `${effort} (current)` }]

  return (
    <Card className="mb-3 gap-2.5 p-3">
      <div className={MONO}>BOT_CMD <span className={NOTE}>launch command</span></div>
      {ollama && (
        <div className="text-[11px] text-warn">
          This bot runs on Ollama: its model is chosen above, and channels and --remote-control do nothing.
        </div>
      )}
      {agy === 'grok' ? (
        <div className={NOTE}>This bot runs on Grok Build: its launch command is set in its .env (BOT_CMD), and its model is shown in Model above.</div>
      ) : agy ? (
        <div className={NOTE}>This bot runs on Antigravity: its model is chosen in Model &amp; effort above.</div>
      ) : (<>
      <div className="flex flex-wrap gap-x-3 gap-y-2.5">
        <Choice label="Model" value={model} options={modelOpts} onChange={v => { setModel(v); setDirty(true) }} />
        <Choice label="Effort" value={effort} options={effortOpts} onChange={v => { setEffort(v); setDirty(true) }} />
      </div>
      <div className={NOTE}>
        Effort is how much thinking each turn spends — the other half of cost, alongside the model.
        Unset inherits the session default. Lower it for bots that mostly tick; leave it high where the bot judges work or debugs failures.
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
          Channels <span className={NOTE}>how this bot RECEIVES messages — unchecking one makes it deaf there</span>
        </div>
        <div className="flex flex-wrap gap-x-4">
          {KNOWN_CHANNELS.map(c => (
            <Toggle key={c.spec} id={`chan-${c.spec}`} checked={chans.has(c.spec)} onChange={on => toggleChan(c.spec, on)}>
              <span className={MONO}>{c.label}</span>
              <span className={NOTE}>{c.hint}</span>
            </Toggle>
          ))}
        </div>
        {!ollama && allChannels.length === 0 && (
          <div className="text-[11px] text-warn">
            ⚠ No channels selected — this bot will start, report healthy, and be unreachable on every surface.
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
  { title: 'Identity & paths', match: k => ['BOT_DIR', 'SEEYOURAI_DIR', 'TMUX_SESSION', 'BOT_REPO', 'BRANCH', 'EXTRA_PATH', 'BOT_NAME', 'BOT_EMOJI'].includes(k) },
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

const GROUP_TITLE = 'mb-1.5 text-[12px] font-semibold tracking-[.04em] text-faint uppercase'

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
  if (m.harness === 'antigravity') return <AgyModelPanel bot={bot} m={m} row={row} />
  if (m.harness === 'grok') {
    return (
      <Card className={BOX}>
        <div className={`${MONO} mb-2`}>Model</div>
        {row('Running on', m.observed
          ? <b title={m.observed.model}>{m.observed.model}</b>
          : <span className="text-faint">not seen yet</span>,
        m.observed ? `last seen ${relative(m.observed.at)}` : undefined)}
        {row('Launch command', m.configured ?? <span className="text-faint">no -m: Grok Build's default</span>)}
        <div className={`${NOTE} mt-1.5`}>Grok Build picks its own model unless BOT_CMD names one with -m. Third-party models inside Grok Build are billed separately.</div>
      </Card>
    )
  }
  return (
    <Card className={BOX}>
      <div className={`${MONO} mb-2`}>Model &amp; effort</div>
      {row('Running on', m.observed
        ? <><b title={m.observed.model}>{friendlyModel(m.observed.model)}</b> <span className={`${NOTE} whitespace-nowrap`}>{m.observed.model}</span></>
        : <span className="text-faint">not seen yet</span>,
      m.observed ? `last seen ${relative(m.observed.at)}` : undefined)}
      {row('Launch command', m.configured ? friendlyModel(m.configured) : <span className="text-faint">no --model: Claude's default</span>)}
      {row('Effort', <b>{m.effort.level}</b>, m.effort.source)}
      <div className={`${NOTE} mt-1.5`}>
        The model is read from the bot's latest turn. Claude does not record effort, so that is the configured setting, unless changed in the session with /effort.
      </div>
    </Card>
  )
}

// An Antigravity bot: the models `agy models` lists (read once when the page opens; no model
// call), saved as --model in its launch command, which applies when it restarts. If agy cannot be
// run here, the list holds its current model only.
function AgyModelPanel({ bot, m, row }: { bot: string; m: BotModelInfo; row: (label: string, value: ReactNode, note?: string) => ReactNode }) {
  const [choices, setChoices] = useState<NonNullable<BotModelInfo['choices']> | null>(null)
  const [pick, setPick] = useState(m.configured ?? '')
  const [saved, setSaved] = useState(m.configured ?? '')
  const [busy, setBusy] = useState(false)
  const [restartDue, setRestartDue] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api.botModelChoices(bot, true).then(r => { if (live) setChoices(r.choices ?? null) }, e => { if (live) setErr(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [bot])
  const listed = choices?.models ?? []
  const options = [{ value: '', label: "agy's default" }, ...listed.map(c => ({ value: c.id, label: c.label }))]
  for (const id of [m.configured, m.observed?.model]) {
    if (id && !options.some(o => o.value === id)) options.push({ value: id, label: `${agyModel(id).model || id} (current)` })
  }
  const save = async () => {
    setBusy(true); setErr(null)
    try { const r = await api.setBotModel(bot, pick); setSaved(r.configured ?? ''); setRestartDue(true) }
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
      <div className={`${MONO} mb-2`}>Model &amp; effort</div>
      {row('Running on', m.observed
        ? <><b title={m.observed.model}>{agyModel(m.observed.model).model}</b> <span className={`${NOTE} whitespace-nowrap`}>{m.observed.model}</span></>
        : <span className="text-faint">not seen yet</span>,
      m.observed ? `last seen ${relative(m.observed.at)}` : undefined)}
      <div className="mt-1 flex flex-wrap items-end gap-2">
        <Choice label="Model" value={pick} options={options} onChange={setPick} />
        <Button disabled={busy || pick === saved} onClick={save}>{busy ? '…' : 'Save'}</Button>
      </div>
      {err && <ErrorBox error={err} />}
      {restartDue && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="text-sm text-warn">⚠️ Saved to disk — restart to apply.</span>
          <Button variant="destructive" disabled={busy} onClick={restart}>Restart to apply</Button>
        </div>
      )}
      <div className={`${NOTE} mt-1.5`}>
        {choices === null ? 'Asking agy which models it has…' : choices.error && !listed.length ? `agy could not list its models here (${choices.error}).` : 'The models agy lists. The effort is part of each model.'}
      </div>
    </Card>
  )
}

// The bot's .env. Secrets are masked behind Reveal. Edits reach disk at once but take effect
// on restart, so the panel says so.
// Skills: the library in the brain, one switch each for this bot, and what the bot has of its own
// or from the install, read-only. A change applies when the bot next starts.
export function BotSkillsPanel({ bot }: { bot: string }) {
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
      {lib.data && !library.length && <div className={NOTE}>No skills in your library yet. Add one as <span className={MONO}>{lib.data.dir}/&lt;name&gt;/SKILL.md</span>, then switch it on here.</div>}
      {library.map(s => (
        <div key={s.name} className="flex min-h-11 items-start gap-2 py-1">
          <Switch id={`skill-${s.name}`} checked={s.on} disabled={busy === s.name} onCheckedChange={on => void flip(s.name, on)} className="mt-1" />
          <Label htmlFor={`skill-${s.name}`} className="min-w-0 flex-col items-start gap-0 text-sm font-normal">
            <span className={MONO}>{s.name}</span>
            {s.description && <span className={NOTE}>{s.description}</span>}
          </Label>
        </div>
      ))}
      {changed && <div className={`${NOTE} mt-1`}>Saved. {lib.data?.applies ?? 'Applies when the bot next starts.'}</div>}
      {others.length > 0 && (
        <>
          <Separator className="my-2" />
          <div className={`${NOTE} mb-1`}>Skills this bot already has: its own, the install's and plugins' (read-only)</div>
          {others.map(s => (
            <div key={s.name} className="flex flex-wrap items-center gap-x-2 py-0.5">
              <span className={MONO}>{s.name}</span>
              <Badge variant="outline">{s.source === 'project' ? 'in this bot' : s.source === 'plugin' ? 'plugin' : 'all bots'}</Badge>
              {s.description && <span className={`${NOTE} basis-full`}>{s.description}</span>}
            </div>
          ))}
        </>
      )}
    </Card>
  )
}

export function BotConfigPanel({ bot }: { bot: string }) {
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
      {err && <ErrorBox error={err} />}
      {entries === null ? <Loading what="config" /> : (
        <div className="mt-2.5">
          {otherToolIn(entries) === 'grok' ? <GrokRunsOn />
            : otherToolIn(entries) === 'antigravity'
            ? <AgyRunsOn />
            : <ProviderPanel bot={bot} edits={edits} onSaved={() => { setDirty(true); void load(reveal) }} />}
          {shownGroups(entries).map(g => {
            const cmd = g.items.filter(e => e.key === 'BOT_CMD' && !e.masked)
            const telegram = g.title === TELEGRAM_GROUP
            const rows = g.items.filter(e => !(e.key === 'BOT_CMD' && !e.masked) && !(telegram && e.key === TELEGRAM_TOKEN))
            return (
              <div key={g.title} className="mb-4">
                <div className={GROUP_TITLE}>{g.title}</div>
                {g.title === TELEMETRY_GROUP && (
                  <div className="mb-2 text-[11px] text-warn">
                    ⚠️ Actually delivered via <code>.claude/settings.json</code> — editing these <code>.env</code> values alone won’t change what’s exported (the harness doesn’t forward arbitrary <code>.env</code> keys to the model process).
                  </div>
                )}
                {telegram && (
                  <TelegramPanel bot={bot} token={g.items.find(e => e.key === TELEGRAM_TOKEN)} edits={edits}
                    onSaveToken={saveToken} onRemoveToken={removeToken} onChanged={() => void changed()} />
                )}
                {g.title === 'Launch command' && <PermissionModePanel bot={bot} edits={edits} onChanged={() => void changed()} />}
                {cmd.map(e => (
                  <BotCmdEditor key={e.key} value={e.value} ollama={entries.some(x => x.key === 'BOT_PROVIDER' && x.value !== '')} agy={otherToolIn(entries)} busy={busy === e.key} onSave={v => save(e.key, v)} />
                ))}
                {rows.map(e => (
                  <ConfigRow key={e.key} entry={e} busy={busy === e.key}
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
          <span className="text-sm text-warn">⚠️ Saved to disk — restart to apply.</span>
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
export function otherToolIn(entries: { key: string; value: string }[]): 'antigravity' | 'grok' | null {
  const v = entries.find(x => x.key === 'BOT_HARNESS')?.value.trim().toLowerCase() ?? ''
  return /^(antigravity|agy)$/.test(v) ? 'antigravity' : /^(grok|grok-build)$/.test(v) ? 'grok' : null
}

/** The config groups Settings shows. Telegram reaches Claude Code bots only (through its channel
 *  plugin), so a grok or Antigravity bot gets no Telegram settings: turning it on would put a
 *  Claude plugin flag in a launch command that is not Claude's. */
export function shownGroups(entries: ConfigEntry[]) {
  const other = otherToolIn(entries)
  return groupConfig(entries).filter(g => !(other && g.title === TELEGRAM_GROUP))
}

/** How a Grok Build bot is reached: the same inbox and hooks as Antigravity's, through its project's `.grok/`. */
export function GrokReach({ channels }: { channels: string[] }) {
  return (
    <div data-testid="grok-reach">
      <div className="chips">{channels.map(c => <span key={c} className="tag">{c}</span>)}</div>
      <div className="mt-2 text-[11px]">
        Reached through its seeyourai setup in .grok/: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach a Grok Build bot.
      </div>
    </div>
  )
}

/** How an Antigravity bot is reached: its plugin's channel servers drop each message in its inbox, and its hooks hand it over. Nothing in BOT_CMD. */
export function AgyReach({ channels }: { channels: string[] }) {
  return (
    <div data-testid="agy-reach">
      <div className="chips">{channels.map(c => <span key={c} className="tag">{c}</span>)}</div>
      <div className="mt-2 text-[11px]">
        Reached through its seeyourai plugin: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach an Antigravity bot yet.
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
          ) : me.harness === 'grok' ? (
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
            <Badge variant="outline" title="sub-agents running in this session">🤖 {me.activeAgents} agent{me.activeAgents === 1 ? '' : 's'}</Badge>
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
        <div className={me.typedWeb ? 'text-[11px]' : 'text-[11px] text-warn'}>
          {me.typedWeb
            ? 'Runs on a local model: web chat is typed into its session. No other channel works.'
            : 'Runs on a local model and its .mcp.json has no web server: nothing reaches it but schedules.'}
        </div>
      ) : me.harness === 'antigravity' ? (
        <AgyReach channels={me.channels} />
      ) : me.harness === 'grok' ? (
        <GrokReach channels={me.channels} />
      ) : states.length === 0 ? (
        <div className="text-[11px] text-warn">
          No channels declared — this bot will start, report healthy, and be unreachable on every surface.
        </div>
      ) : (
        <>
          <ChannelChips states={states} declared={me.channels} delivery={me.delivery} running={me.running} />
          <div className="mt-2.5">
            {states.map(c => (
              <div key={c.spec} className="mb-0.75 text-[11px]">
                <span className={MONO}>{c.name}</span>{' '}
                <span className="text-faint">{c.detail}</span>
              </div>
            ))}
          </div>
          {down.length > 0 && (
            <div className="mt-2 text-[11px] text-destructive">
              ⚠ Declared but not running: {down.map(c => c.name).join(', ')} — messages sent here are lost, not queued.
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
      <Button asChild variant="outline"><Link to={`/terminal?bot=${encodeURIComponent(bot)}`}>Terminal</Link></Button>
    </Card>
  )
}
