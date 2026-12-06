// A single bot: how it is doing (above the tabs), then its tabs (bot-tabs.ts): Chat, Board, Activity,
// Schedules, Memory (what it is made of, and a read-only look inside its folder) and Settings.
//
// Containment is enforced on the SERVER (lib/bot/botfiles.ts), never here. A withheld file is
// listed as withheld, with the server's reason.

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { api, bytes, modelMix, modelNotes, money, relative, shortModel, type ConfigEntry, type FileEntry, type Inventory } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { friendlyModel } from '../../lib/claude/model-name.ts'
import { Empty, ErrorBox, Loading, Panel, Stat } from '../components/basics.tsx'
import { ChannelChips, LinksSection, useHostMap } from '../components/bot-badges.tsx'
import { BOOL_FLAGS, buildBotCmd, EFFORT_CHOICES, KNOWN_CHANNELS, MODEL_CHOICES, parseBotCmd } from '../botcmd.ts'
import { BotAdmin, BotBanner, Removed } from '../components/BotAdmin.tsx'
import { ProviderPanel } from '../components/ProviderPanel.tsx'
import { AvatarPanel } from '../components/AvatarPanel.tsx'
import { TelegramPanel } from '../components/TelegramPanel.tsx'
import { Link, useBotState } from '../components/bot-parts.tsx'
import { botTabHref, type BotTab } from '../bot-tabs.ts'
import { BotActivityTab, BotChatTab, BotTabBar } from '../components/BotTabs.tsx'
import { BoardTab } from '../components/BoardTab.tsx'
import { BotWorkSummary } from '../components/WorkSections.tsx'
import { ReachButtons } from '../components/ReachButtons.tsx'
import { AgendaView } from './AgendaView.tsx'

function InventoryBlocks({ inv }: { inv: Inventory }) {
  return (
    <>
      <div className="grid cols4">
        <Stat n={inv.counts.skills} k="skills" />
        <Stat n={inv.counts.commands} k="commands" />
        <Stat n={inv.counts.mcpServers + inv.counts.channels} k="mcp / channels" />
        <Stat n={inv.counts.memories} k="memories" />
        <Stat n={inv.counts.schedules} k="schedules" />
      </div>

      {inv.errors.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {inv.errors.map((e, i) => <ErrorBox key={i} error={e} />)}
        </div>
      )}

      {inv.skills.length > 0 && (
        <>
          <div className="h2">Skills</div>
          <div className="grid cols2">
            {inv.skills.map(s => (
              <div className="card" key={s.path || s.name}>
                <div className="row" style={{ gap: 8 }}>
                  <b>{s.name}</b>
                  <span className="tag">{s.source}</span>
                </div>
                {s.description && <div className="small muted" style={{ marginTop: 6 }}>{s.description}</div>}
              </div>
            ))}
          </div>
        </>
      )}

      {inv.commands.length > 0 && (
        <>
          <div className="h2">Commands</div>
          {/* Chips, not cards: this is a reference list answering "what can I
              type", and the console above already surfaces each description on
              hover. Cards here would push the real inventory below the fold. */}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
            {inv.commands.map(c => (
              <span key={c.name} className="tag mono-sm" title={c.description || c.source}>/{c.name}</span>
            ))}
          </div>
          {inv.note && <div className="tiny faint" style={{ marginBottom: 14 }}>{inv.note}</div>}
        </>
      )}

      {(inv.mcpServers.length > 0 || inv.channels.length > 0) && (
        <>
          <div className="h2">MCP servers &amp; channels</div>
          <div className="grid cols2">
            {inv.mcpServers.map(m => (
              <div className="card" key={m.name}>
                <div className="row" style={{ gap: 8 }}>
                  <b>{m.name}</b>
                  <span className="tag">{m.transport}</span>
                </div>
                <div className="tiny faint mono-sm" style={{ marginTop: 6, wordBreak: 'break-all' }}>{m.command}</div>
                {m.envKeys.length > 0 && (
                  <div className="chips" style={{ marginTop: 8 }}>
                    {/* Key NAMES only. The server never reads these values, and
                        neither does this page. */}
                    {m.envKeys.map(k => <span className="tag" key={k}>{k}</span>)}
                  </div>
                )}
              </div>
            ))}
            {inv.channels.map(c => (
              <div className="card" key={c.name}>
                <div className="row" style={{ gap: 8 }}>
                  <b>{c.name.replace(/^plugin:/, '')}</b>
                  <span className="tag">{c.kind}</span>
                </div>
                <div className="tiny faint mono-sm" style={{ marginTop: 6 }}>{c.provides}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* The server ships this caveat; surfacing it stops the list reading as
          exhaustive when account-level connectors cannot be enumerated. */}
      {inv.note && <div className="tiny faint" style={{ marginTop: 12 }}>{inv.note}</div>}
    </>
  )
}

function FileBrowser({ bot, initialPath }: { bot: string; initialPath: string }) {
  const [path, setPath] = useState(initialPath)
  const [file, setFile] = useState<{ path: string; content: string; truncated: boolean; size: number } | null>(null)
  const [fileErr, setFileErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const listing = usePoll(() => api.files(bot, path), 0, [bot, path])

  // Keep the URL in step so a folder can be linked, bookmarked and refreshed.
  useEffect(() => {
    const url = botTabHref(bot, 'memory', path)
    if (location.pathname + location.search !== url) history.replaceState({}, '', url)
  }, [bot, path])

  const openDir = (p: string) => { setPath(p); setFile(null); setFileErr(null) }

  const openFile = async (e: FileEntry) => {
    if (e.blocked) return
    setBusy(true); setFileErr(null)
    try {
      const f = await api.file(bot, e.path)
      setFile({ path: f.path, content: f.content, truncated: f.truncated, size: f.size })
    } catch (err) {
      setFile(null)
      setFileErr(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const segs = path ? path.split('/') : []

  return (
    <>
      <div className="h2">Files</div>
      <div className="card">
        <div className="crumb">
          <span className="seg" onClick={() => openDir('')}>{bot}</span>
          {segs.map((s, i) => (
            <span key={i}>
              <span className="faint"> / </span>
              <span className="seg" onClick={() => openDir(segs.slice(0, i + 1).join('/'))}>{s}</span>
            </span>
          ))}
        </div>

        <div style={{ marginTop: 10 }}>
          {listing.error && <ErrorBox error={listing.error} />}
          {!listing.data && listing.loading && <Loading what="Listing" />}
          {listing.data && (
            <>
              {path && (
                <div className="frow" onClick={() => openDir(listing.data!.parent ?? '')}>
                  <span>↩</span><span>..</span>
                </div>
              )}
              {listing.data.entries.length === 0 && <Empty>This folder is empty.</Empty>}
              {listing.data.entries.map(e => (
                <div
                  key={e.path}
                  className={`frow ${e.blocked ? 'blocked' : ''}`}
                  onClick={() => (e.kind === 'dir' ? (e.blocked ? undefined : openDir(e.path)) : openFile(e))}
                  title={e.blocked ?? e.path}
                >
                  <span>{e.kind === 'dir' ? '📁' : '📄'}</span>
                  <span>{e.name}</span>
                  {/* Marked, not removed — see the note at the top of this file. */}
                  {e.blocked && <span className="tag warn" style={{ marginLeft: 6 }}>not shown · {e.blocked}</span>}
                  <span className="size">{bytes(e.size)}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {busy && <Loading what="Reading" />}
      {fileErr && <div style={{ marginTop: 12 }}><div className="withheld">{fileErr}</div></div>}

      {file && (
        <div style={{ marginTop: 12 }}>
          <div className="row between" style={{ marginBottom: 8 }}>
            <span className="mono-sm muted">{file.path}</span>
            <span className="tiny faint">
              {bytes(file.size)}{file.truncated && ' · truncated to the read cap'}
            </span>
          </div>
          <div className="filebody">{file.content}</div>
        </div>
      )}
    </>
  )
}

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
    <tr>
      <td className="mono-sm" style={{ padding: '5px 8px 5px 0', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
        {entry.key}{entry.secret && <span className="tag" style={{ marginLeft: 6 }}>secret</span>}
      </td>
      <td style={{ padding: '5px 0', width: '100%' }}>
        <input
          className="field"
          style={{ width: '100%' }}
          value={val}
          placeholder={entry.masked ? '••••• — Reveal to edit' : ''}
          disabled={entry.masked}
          onChange={e => { setVal(e.target.value); setEdited(true) }}
        />
      </td>
      <td style={{ padding: '5px 0 5px 8px', whiteSpace: 'nowrap' }}>
        <button className="btn" disabled={!edited || busy || entry.masked} onClick={() => onSave(val)}>
          {busy ? '…' : 'Save'}
        </button>
        <button className="btn ghost" disabled={busy} onClick={onRemove} style={{ marginLeft: 6 }} title="remove key">✕</button>
      </td>
    </tr>
  )
}

// BOT_CMD as controls: a model dropdown, checkboxes for known flags, and an "advanced" field
// for everything else, so nothing is dropped. Unset model or effort inherits the default.
const MODEL_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Default (no --model) — inherits ~/.claude/settings.json' },
  ...MODEL_CHOICES,
]
const EFFORT_OPTIONS: { value: string; label: string }[] = [{ value: '', label: 'Default (no --effort)' }, ...EFFORT_CHOICES]

function BotCmdEditor({ value, busy, onSave, ollama }: { value: string; busy: boolean; onSave: (v: string) => void; ollama?: boolean }) {
  const [base, setBase] = useState('claude')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [flags, setFlags] = useState<Set<string>>(new Set())
  const [chans, setChans] = useState<Set<string>>(new Set())
  const [otherChans, setOtherChans] = useState('')
  const [rest, setRest] = useState('')
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    const p = parseBotCmd(value)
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
  const built = buildBotCmd(base, model, flags, allChannels, rest.trim() ? rest.trim().split(/\s+/) : [], effort)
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
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <div className="mono-sm" style={{ marginBottom: 10 }}>BOT_CMD <span className="tiny faint">launch command</span></div>
      {ollama && (
        <div className="tiny" style={{ color: 'var(--warn)', marginBottom: 10 }}>
          This bot runs on Ollama: its model is chosen above, and channels and --remote-control do nothing.
        </div>
      )}
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <label className="small muted">Model</label>
        <select className="field" style={{ flex: 'none', minWidth: 200, maxWidth: '100%' }}
          value={model} onChange={e => { setModel(e.target.value); setDirty(true) }}>
          {modelOpts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <label className="small muted">Effort</label>
        <select className="field" style={{ flex: 'none', minWidth: 260, maxWidth: '100%' }}
          value={effort} onChange={e => { setEffort(e.target.value); setDirty(true) }}>
          {effortOpts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      <div className="tiny faint" style={{ marginTop: -4, marginBottom: 10 }}>
        Effort is how much thinking each turn spends — the other half of cost, alongside the model.
        Unset inherits the session default. Lower it for bots that mostly tick; leave it high where the bot judges work or debugs failures.
      </div>
      <div className="row" style={{ gap: 16, flexWrap: 'wrap', marginBottom: 10 }}>
        {BOOL_FLAGS.map(f => (
          <label key={f.flag} className="small mono-sm row" style={{ gap: 6, cursor: 'pointer', alignItems: 'center' }}>
            <input type="checkbox" checked={flags.has(f.flag)} onChange={e => toggleFlag(f.flag, e.target.checked)} />
            {f.label}
          </label>
        ))}
      </div>
      <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, marginBottom: 10 }}>
        <div className="small muted" style={{ marginBottom: 6 }}>
          Channels <span className="tiny faint">how this bot RECEIVES messages — unchecking one makes it deaf there</span>
        </div>
        <div className="row" style={{ gap: 16, flexWrap: 'wrap', marginBottom: 8 }}>
          {KNOWN_CHANNELS.map(c => (
            <label key={c.spec} className="small row" style={{ gap: 6, cursor: 'pointer', alignItems: 'center' }}>
              <input type="checkbox" checked={chans.has(c.spec)} onChange={e => toggleChan(c.spec, e.target.checked)} />
              <span className="mono-sm">{c.label}</span>
              <span className="tiny faint">{c.hint}</span>
            </label>
          ))}
        </div>
        {!ollama && allChannels.length === 0 && (
          <div className="tiny" style={{ color: 'var(--warn, #c93)', marginBottom: 8 }}>
            ⚠ No channels selected — this bot will start, report healthy, and be unreachable on every surface.
          </div>
        )}
        <label className="small muted" style={{ display: 'block', marginBottom: 4 }}>
          Other channels <span className="tiny faint">space-separated, for anything unusual</span>
        </label>
        <input className="field" style={{ width: '100%' }} value={otherChans}
          onChange={e => { setOtherChans(e.target.value); setDirty(true) }} />
      </div>
      <div style={{ marginBottom: 10 }}>
        <label className="small muted" style={{ display: 'block', marginBottom: 4 }}>
          Advanced <span className="tiny faint">any other flags — edited verbatim</span>
        </label>
        <input className="field" style={{ width: '100%' }} value={rest}
          onChange={e => { setRest(e.target.value); setDirty(true) }} />
      </div>
      <div className="mono-sm faint" style={{ marginBottom: 10, wordBreak: 'break-all' }}>{built}</div>
      <button className="btn" disabled={!dirty || busy} onClick={() => { onSave(built); setDirty(false) }}>
        {busy ? '…' : 'Save BOT_CMD'}
      </button>
    </div>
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
const groupHeadStyle: CSSProperties = { fontSize: 12, letterSpacing: '.04em', textTransform: 'uppercase', opacity: .7, marginBottom: 6 }

// The bot's .env. Secrets are masked behind Reveal. Edits reach disk at once but take effect
// on restart, so the panel says so.
// Which model and effort this bot runs. The model is read off its newest turn (so it is what ran,
// whatever /model said); the effort is only what is configured, since Claude does not record it.
function ModelEffortPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.botModel(bot), 30_000, [bot])
  const m = state.data?.bot === bot ? state.data : null
  if (!m) return null
  const row = (label: string, value: ReactNode, note?: string) => (
    <div className="row" style={{ gap: 8, alignItems: 'baseline', marginBottom: 4, flexWrap: 'wrap' }}>
      <span className="faint" style={{ minWidth: 110 }}>{label}</span>
      <span>{value}</span>
      {note && <span className="tiny faint">{note}</span>}
    </div>
  )
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <div className="mono-sm" style={{ marginBottom: 8 }}>Model &amp; effort</div>
      {row('Running on', m.observed
        ? <><b title={m.observed.model}>{friendlyModel(m.observed.model)}</b> <span className="tiny faint" style={{ whiteSpace: 'nowrap' }}>{m.observed.model}</span></>
        : <span className="faint">not seen yet</span>,
      m.observed ? `last seen ${relative(m.observed.at)}` : undefined)}
      {row('Launch command', m.configured ? friendlyModel(m.configured) : <span className="faint">no --model: Claude's default</span>)}
      {row('Effort', <b>{m.effort.level}</b>, m.effort.source)}
      <div className="tiny faint" style={{ marginTop: 6 }}>
        The model is read from the bot's latest turn. Claude does not record effort, so that is the configured setting, unless changed in the session with /effort.
      </div>
    </div>
  )
}

function BotConfigPanel({ bot }: { bot: string }) {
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
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="h2" style={{ margin: 0 }}>Config <span className="tiny faint">bots/{bot}.env</span></div>
        <label className="small muted row" style={{ gap: 6, cursor: 'pointer', alignItems: 'center' }}>
          <input type="checkbox" checked={reveal} onChange={e => setReveal(e.target.checked)} /> Reveal secrets
        </label>
      </div>
      {err && <ErrorBox error={err} />}
      {entries === null ? <Loading what="config" /> : (
        <div style={{ marginTop: 10 }}>
          <ProviderPanel bot={bot} edits={edits} onSaved={() => { setDirty(true); void load(reveal) }} />
          <AvatarPanel bot={bot} />
          {groupConfig(entries).map(g => {
            const cmd = g.items.filter(e => e.key === 'BOT_CMD' && !e.masked)
            const telegram = g.title === TELEGRAM_GROUP
            const rows = g.items.filter(e => !(e.key === 'BOT_CMD' && !e.masked) && !(telegram && e.key === TELEGRAM_TOKEN))
            return (
              <div key={g.title} style={{ marginBottom: 16 }}>
                <div className="h2" style={groupHeadStyle}>{g.title}</div>
                {g.title === TELEMETRY_GROUP && (
                  <div className="tiny" style={{ color: 'var(--warn)', marginBottom: 8 }}>
                    ⚠️ Actually delivered via <code>.claude/settings.json</code> — editing these <code>.env</code> values alone won’t change what’s exported (the harness doesn’t forward arbitrary <code>.env</code> keys to the model process).
                  </div>
                )}
                {telegram && (
                  <TelegramPanel bot={bot} token={g.items.find(e => e.key === TELEGRAM_TOKEN)} edits={edits}
                    onSaveToken={saveToken} onRemoveToken={removeToken} onChanged={() => void changed()} />
                )}
                {cmd.map(e => (
                  <BotCmdEditor key={e.key} value={e.value} ollama={entries.some(x => x.key === 'BOT_PROVIDER' && x.value !== '')} busy={busy === e.key} onSave={v => save(e.key, v)} />
                ))}
                {rows.length > 0 && (
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <tbody>
                      {rows.map(e => (
                        <ConfigRow key={e.key} entry={e} busy={busy === e.key}
                          onSave={v => save(e.key, v)} onRemove={() => remove(e.key)} />
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )
          })}
          <div className="h2" style={groupHeadStyle}>Add key</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              <tr>
                <td style={{ padding: '5px 8px 5px 0' }}>
                  <input className="field" style={{ width: 160 }} placeholder="NEW_KEY"
                    value={newKey} onChange={e => setNewKey(e.target.value.toUpperCase())} />
                </td>
                <td style={{ padding: '5px 0' }}>
                  <input className="field" style={{ width: '100%' }} placeholder="value"
                    value={newVal} onChange={e => setNewVal(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') void addNew() }} />
                </td>
                <td style={{ padding: '5px 0 5px 8px', whiteSpace: 'nowrap' }}>
                  <button className="btn" disabled={!newKey.trim() || busy === newKey.trim()} onClick={addNew}>Add</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {dirty && (
        <div className="row" style={{ gap: 12, alignItems: 'center', marginTop: 12 }}>
          <span className="small" style={{ color: 'var(--warn)' }}>⚠️ Saved to disk — restart to apply.</span>
          <button className="btn" style={{ background: '#241414', border: '1px solid #7a3838', color: '#f0a0a0' }}
            disabled={busy === '__restart'} onClick={restart}>
            {busy === '__restart' ? 'Restarting…' : 'Restart to apply'}
          </button>
        </div>
      )}
      <div className="tiny faint" style={{ marginTop: 8 }}>
        By default no sign-in is needed on this machine or the tailnet, so anyone there can read and change this. Secret-named keys stay masked until “Reveal”.
      </div>
    </div>
  )
}

// Is it actually on Telegram right now? Observed, from /api/fleet (local host only). Polled
// slowly: each read spawns a `ps`.
function ChannelStatusPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.fleet(), 15_000, [bot])
  const me = state.data?.bots.find(b => b.bot === bot)
  if (!me) return null
  const states = me.channelStates ?? []
  const down = states.filter(c => c.health === 'not-connected')

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div className="mono-sm">Reachability <span className="tiny faint">observed, not declared</span></div>
        <div className="row" style={{ gap: 6 }}>
          {/* Same "observed not declared" spirit as the panel title: `model` is
              only the --model flag BOT_CMD declares (almost never set, and
              stale the instant a `/model` switch happens in the REPL).
              observedModel is read off the live transcript's newest turn — show
              it as primary, and surface the declared flag too when it disagrees,
              since that mismatch is exactly the thing worth seeing. */}
          {me.observedModel ? (
            <span
              className="tag mono-sm"
              title={`observed on last turn${me.observedModelAt ? ` · ${relative(me.observedModelAt)}` : ''}`}
            >
              {shortModel(me.observedModel)}
            </span>
          ) : (
            me.model && <span className="tag mono-sm">{shortModel(me.model)}</span>
          )}
          {/* Same one-group treatment as the fleet card: unpinned / disagrees
              with the declared flag / how old the reading is. Inline, not just
              in the tooltip — there is no hover on a phone. */}
          {(() => {
            const notes = modelNotes(me.observedModel, me.model, me.observedModelAt)
            return notes.length ? (
              <span className="tiny faint" title="how much to trust the model shown">({notes.join(' · ')})</span>
            ) : null
          })()}
          {/* Same fleet poll, same "observed not declared" spirit: sub-agents run
              in-process and appear in no process table. Hidden when none. */}
          {!!me.activeAgents && (
            <span className="tag" title="sub-agents running in this session">🤖 {me.activeAgents} agent{me.activeAgents === 1 ? '' : 's'}</span>
          )}
          {me.effort && me.effort !== 'session-default' && (
            <span className="tag" title="reasoning effort (--effort)">effort: {me.effort}</span>
          )}
        </div>
      </div>
      {/* The chip above is ONE model — whatever the last turn ran on. This is
          where today's money actually went, which for a bot that delegates is a
          different answer: the lead session and its sub-agents usually run
          different models, and 🤖 marks how much of each model's spend was
          sub-agents. Same today-scoped numbers as the fleet card. */}
      {!!me.modelsToday?.length && (
        <div className="tiny faint" style={{ marginBottom: 8, lineHeight: 1.6 }}>
          today {money(me.costToday)} · {modelMix(me.modelsToday, 4).join(' · ')}
          {/* The legend earns its space only when a 🤖 is actually on screen. */}
          {me.modelsToday.some(m => m.subMessages > 0) && (
            <span title="share of that model's spend that ran inside sub-agents"> · 🤖 = sub-agents</span>
          )}
        </div>
      )}
      {me.provider ? (
        <div className="tiny" style={{ color: me.typedWeb ? undefined : 'var(--warn)' }}>
          {me.typedWeb
            ? 'Runs on a local model: web chat is typed into its session. No other channel works.'
            : 'Runs on a local model and its .mcp.json has no web server: nothing reaches it but schedules.'}
        </div>
      ) : states.length === 0 ? (
        <div className="tiny" style={{ color: 'var(--warn)' }}>
          No channels declared — this bot will start, report healthy, and be unreachable on every surface.
        </div>
      ) : (
        <>
          <ChannelChips states={states} declared={me.channels} delivery={me.delivery} running={me.running} />
          <div style={{ marginTop: 10 }}>
            {states.map(c => (
              <div key={c.spec} className="tiny" style={{ marginBottom: 3 }}>
                <span className="mono-sm">{c.name}</span>{' '}
                <span className="faint">{c.detail}</span>
              </div>
            ))}
          </div>
          {down.length > 0 && (
            <div className="tiny" style={{ color: 'var(--err)', marginTop: 8 }}>
              ⚠ Declared but not running: {down.map(c => c.name).join(', ')} — messages sent here are lost, not queued.
            </div>
          )}
        </>
      )}
    </div>
  )
}

// What this bot is serving (links.json), probed and polled slowly.
function BotLinksPanel({ bot }: { bot: string }) {
  const state = usePoll(() => api.links(bot, true), 30_000, [bot])
  if (!state.data) return null
  return <LinksSection data={state.data} />
}

// Chat is a tab now; the Terminal view, where commands are typed into the live session, is here.
export function TerminalLink({ bot }: { bot: string }) {
  return (
    <div className="card bot-talk" style={{ marginBottom: 18 }} data-testid="bot-terminal">
      <span className="small muted">Type a command into {bot}'s live session.</span>
      <Link className="btn ghost" to={`/terminal?bot=${encodeURIComponent(bot)}`}>Terminal</Link>
    </div>
  )
}

export function BotPage({ bot, tab, initialPath }: { bot: string; tab: BotTab; initialPath: string }) {
  const state = usePoll(() => api.inventory(bot), 0, [bot])
  const { hostOf } = useHostMap()
  const host = hostOf(bot)
  // Read once, for the banner (every tab) and Start / Stop / Restart / Remove (Settings).
  const live = useBotState(bot, 4000)
  // Started or stopped: what is connected has to be asked again.
  const life = live.state?.state ?? ''
  const [removed, setRemoved] = useState<{ bot: string; did: string[] } | null>(null)
  if (removed?.bot === bot) return <Removed bot={bot} did={removed.did} />
  return (
    <>
      <Panel state={state} what={`Inspecting ${bot}`}>
        {inv => (
          <>
            <div className="bot-title" style={{ marginBottom: 14 }}>
              <h1 style={{ margin: '0 0 4px', fontSize: 26, letterSpacing: '-0.02em' }}>
                {inv.bot}<span className="botname-host" style={{ fontSize: 18 }}>@{host ?? '…'}</span>
              </h1>
              <span className="sp" />
              <ReachButtons bot={bot} />
            </div>
            <BotBanner live={live} settings={tab === 'settings' ? undefined : botTabHref(bot, 'settings')} />
            <BotWorkSummary bot={bot} />
            <BotTabBar bot={bot} tab={tab} />
            {tab === 'chat' && <BotChatTab bot={bot} />}
            {tab === 'board' && <BoardTab bot={bot} />}
            {tab === 'activity' && <BotActivityTab bot={bot} />}
            {tab === 'schedules' && <AgendaView bot={bot} />}
            {tab === 'memory' && (
              <>
                <InventoryBlocks inv={inv} />
                <FileBrowser bot={bot} initialPath={initialPath} />
              </>
            )}
            {tab === 'settings' && (
              <>
                <BotAdmin key={bot} bot={bot} live={live} onRemoved={did => setRemoved({ bot, did })} />
                <TerminalLink bot={bot} />
                <BotLinksPanel bot={bot} />
                <ModelEffortPanel bot={bot} />
                <ChannelStatusPanel key={life} bot={bot} />
                <BotConfigPanel bot={bot} />
                <div className="small faint" style={{ marginTop: 18 }}>
                  Folder <span className="mono-sm" style={{ wordBreak: 'break-all' }}>{inv.dir}</span>
                </div>
              </>
            )}
          </>
        )}
      </Panel>
    </>
  )
}
