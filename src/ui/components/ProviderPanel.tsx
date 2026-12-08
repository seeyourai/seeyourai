// "Runs on": Claude, or a local model served by Ollama (docs/OLLAMA.md). The rules
// live on the server (commands/bot-provider.ts); this only shows what it says.

import { useEffect, useState } from 'react'
import { api, type ModelList, type OllamaModel, type ProviderState } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { contextOnPick } from '../provider-pick.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Section } from '@/components/Section'
import { Field, Pick, Toggle } from './form-parts.tsx'

/** Radix Select has no empty value: "nothing picked" is this word on the way in and out. */
export const NONE = '__none__'

/** Smallest context worth running Claude Code in. */
export const MIN_CONTEXT = 32768

export const GIVES_UP = [
  'Telegram and every other channel except web chat and schedules, which are typed into its session.',
  'Remote Control.',
  'Bot Mail is not delivered: it waits until the bot reads it with incoming_mail.',
  'Plan usage and cost: it spends none of your plan, and the usage pages do not count it.',
]

export const REPLIES = [
  ['tool', 'With its reply tool', 'Small models forget it, or call it over and over.'],
  ['fallback', 'Reply tool, and its text when it forgets', 'Then the turn’s final text is posted in the thread.'],
  ['text', 'Text replies, no reply tool', 'The final text of each turn is posted. Steadiest with small models; no pictures or reactions.'],
] as const

/** `a` and `a:latest` are the same model. */
const same = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '')

export function modelLabel(m: OllamaModel): string {
  const bits = [
    m.size && !m.cloud ? `${(m.size / 1e9).toFixed(1)} GB` : '',
    m.numCtx ? `${m.numCtx} ctx` : '',
    m.tools === false ? 'no tools' : '',
    m.cloud ? 'cloud' : '',
  ].filter(Boolean)
  return m.name + (bits.length ? ` (${bits.join(', ')})` : '')
}

/** What is doubtful about this model and context. */
export function doubts(model: string, context: string, list: ModelList | null): string[] {
  const out: string[] = []
  const m = list?.ok ? list.models.find(x => same(x.name, model)) : undefined
  if (list?.ok && model && !m) out.push(`${model} is not installed in Ollama.`)
  if (m?.tools === false) out.push('This model cannot call tools, so it can neither work nor reply.')
  if (m?.cloud) out.push('This model runs on Ollama’s servers, not on this machine: every prompt leaves it.')
  const n = Number(context)
  const num = /^\d+$/.test(context.trim()) ? n : undefined
  if (m && m.numCtx === null) {
    out.push('This model was made without num_ctx, so Ollama’s own default applies (normally 4096, smaller than Claude Code’s prompt). Make one with PARAMETER num_ctx 32768 or more.')
  } else if (m?.numCtx && m.numCtx < MIN_CONTEXT) {
    out.push(`This model’s num_ctx is ${m.numCtx}. Claude Code needs ${MIN_CONTEXT} or more.`)
  } else if (num !== undefined && num < MIN_CONTEXT) {
    out.push(`A context under ${MIN_CONTEXT} is too small for Claude Code.`)
  }
  if (m?.numCtx && num !== undefined && num > m.numCtx) out.push(`The context is larger than the model’s num_ctx (${m.numCtx}): Ollama would silently cut the prompt.`)
  if (!context.trim()) out.push('Without a context size Claude Code assumes 1M tokens and never compacts in time.')
  return out
}

export const Warn = ({ children }: { children: React.ReactNode }) => (
  <div className="mt-2 text-xs wrap-anywhere text-warn">{children}</div>
)

/** An Antigravity bot's "Runs on": shown, not chosen. Switching a bot to or from Antigravity is BOT_HARNESS in its .env, below. */
export function AgyRunsOn() {
  return (
    <Card size="sm" className="mb-3 gap-0 px-3.5" data-testid="provider-panel">
      <Section title="Runs on">
        <div className="flex min-h-8 items-center gap-1.5 text-[13px]" data-testid="runs-on-agy"><b>Antigravity</b><span className="text-[11px] text-faint">Google’s agy CLI, experimental</span></div>
        <div className="text-[11px] text-faint">Chosen by BOT_HARNESS in the keys below. Its model is picked in Model &amp; effort above.</div>
      </Section>
    </Card>
  )
}

/** A Grok Build bot's "Runs on": shown, not chosen (BOT_HARNESS=grok in its .env, docs/GROK.md). */
export function GrokRunsOn() {
  return (
    <Card size="sm" className="mb-3 gap-0 px-3.5" data-testid="provider-panel">
      <Section title="Runs on">
        <div className="flex min-h-8 items-center gap-1.5 text-[13px]" data-testid="runs-on-grok"><b>Grok Build</b><span className="text-[11px] text-faint">xAI’s grok CLI, experimental</span></div>
        <div className="text-[11px] text-faint">Chosen by BOT_HARNESS in the keys below. Its model is grok’s own default unless BOT_CMD names one with -m.</div>
      </Section>
    </Card>
  )
}

export function ProviderPanel({ bot, edits, onSaved }: { bot: string; edits: number; onSaved: () => void }) {
  const [state, setState] = useState<ProviderState | null>(null)
  const [list, setList] = useState<ModelList | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [on, setOn] = useState<'claude' | 'ollama'>('claude')
  const [model, setModel] = useState('')
  const [context, setContext] = useState('')
  const [replies, setReplies] = useState('')
  const [applyCmd, setApplyCmd] = useState(false)

  const load = async () => {
    try {
      const s = await api.provider(bot)
      setState(s); setLoadErr(null)
      setOn(s.provider); setModel(s.model); setContext(s.context); setReplies(s.replies ?? ''); setApplyCmd(false)
    } catch (e) { setLoadErr(e instanceof Error ? e.message : String(e)) }
  }
  useEffect(() => { void load() }, [bot, edits])

  const loadModels = async () => {
    setList(null)
    try { setList(await api.providerModels(bot)) }
    catch (e) { setList({ ok: false, reason: e instanceof Error ? e.message : String(e) }) }
  }
  // Ollama is only asked when someone is looking at it.
  useEffect(() => { if (on === 'ollama') void loadModels() }, [bot, on, edits])

  const pickModel = (name: string) => {
    setModel(name); setDone(null)
    const m = list?.ok ? list.models.find(x => x.name === name) : undefined
    setContext(c => contextOnPick(m, c))
  }

  if (loadErr) return <div className="mb-3"><ErrorBox error={loadErr} /></div>
  if (!state) return <Loading what="what it runs on" />

  const was = state.provider
  const cmd = replies === 'text' ? state.suggestedTextCmd : state.suggestedCmd
  const changed = on !== was || (on === 'ollama' && (
    model.trim() !== state.model || context.trim() !== state.context || replies !== (state.replies ?? '') || applyCmd || !!state.refused))
    || (on === 'claude' && !!state.refused)
  const save = async () => {
    setBusy(true); setErr(null); setDone(null)
    try {
      const r = await api.setProvider(bot, on === 'claude'
        ? { provider: 'claude', applySuggestedCmd: applyCmd, rev: state.rev }
        : { provider: 'ollama', model, context, replies, applySuggestedCmd: applyCmd, rev: state.rev })
      setDone(r.changed ? 'Saved. Restart the bot to apply it.' : 'Nothing to change.')
      if (r.changed) onSaved()
      await load()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const models = list?.ok ? list.models : []
  const known = models.find(m => same(m.name, model))
  const cmdChoice = (text: string) => (
    <Toggle className="mt-2.5" checked={applyCmd} onCheckedChange={v => { setApplyCmd(v); setDone(null) }}
      hint={<span className="mono-sm mt-1 block wrap-anywhere text-foreground">{text}</span>}>
      Also change BOT_CMD to
    </Toggle>
  )
  return (
    <Card size="sm" className="mb-3 gap-0 px-3.5" data-testid="provider-panel">
      <Section title="Runs on">
        <div className="flex flex-wrap gap-x-4" role="radiogroup" aria-label="Runs on">
          {(['claude', 'ollama'] as const).map(v => (
            <Pick key={v} name={`provider-${bot}`} value={v} checked={on === v} disabled={busy}
              onChange={() => { setOn(v); setApplyCmd(false); setErr(null); setDone(null) }}>
              {v === 'claude' ? 'Claude' : 'Ollama'} <span className="text-[11px] text-faint">{v === 'claude' ? 'your login' : 'a local model'}</span>
            </Pick>
          ))}
        </div>
      </Section>
      {state.refused && <Warn>As saved, this bot will not launch: {state.refused}</Warn>}

      {on === 'ollama' && (
        <div className="mt-3">
          {was === 'ollama' ? (
            // Already on Ollama: its model is chosen in the Model dropdown above, the one place for every tool.
            <div className="text-sm" data-testid="provider-model-fixed">
              <span className="text-faint">Model</span> <b>{model}</b>
              <span className="mt-0.5 block text-[11px] text-faint">Change it in the Model dropdown above.</span>
            </div>
          ) : (
            <Field id="provider-model" label="Model">
              <div className="flex gap-2">
                {list?.ok && models.length > 0 ? (
                  <Select value={known?.name ?? (model || NONE)} onValueChange={v => pickModel(v === NONE ? '' : v)}>
                    <SelectTrigger id="provider-model" className="w-full min-w-0 max-desk:data-[size=default]:h-11 pointer-coarse:data-[size=default]:h-11">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {!model && <SelectItem value={NONE} className="max-desk:min-h-11 pointer-coarse:min-h-11">Pick a model…</SelectItem>}
                      {model && !known && <SelectItem value={model} className="max-desk:min-h-11 pointer-coarse:min-h-11">{model} (not installed)</SelectItem>}
                      {models.map(m => <SelectItem key={m.name} value={m.name} className="max-desk:min-h-11 pointer-coarse:min-h-11">{modelLabel(m)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input id="provider-model" value={model} placeholder="model name" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                    onChange={e => { setModel(e.target.value); setDone(null) }} />
                )}
                <Button variant="outline" onClick={loadModels} disabled={!list} title="Ask Ollama again" aria-label="Ask Ollama again">↻</Button>
              </div>
            </Field>
          )}
          {!list && <div className="mt-1.5 text-[11px] text-faint">Asking Ollama…</div>}
          {list?.ok && <div className="mt-1.5 text-[11px] wrap-anywhere text-faint">{models.length ? `${models.length} installed at ${list.url}` : `Ollama runs at ${list.url}, but has no models. Get one that can use tools (ollama.com/search?c=tools): ollama pull <model>`}</div>}
          {list && !list.ok && <Warn>{list.reason}. Start it and press ↻ to choose from a list.</Warn>}

          <div className="mt-4">
            <Field id="provider-context" label="Context" hint="tokens, the model’s num_ctx">
              <Input id="provider-context" className="w-[140px] flex-none" inputMode="numeric" value={context}
                placeholder={String(MIN_CONTEXT)} onChange={e => { setContext(e.target.value); setDone(null) }} />
            </Field>
          </div>
          {model && doubts(model, context, list).map(d => <Warn key={d}>{d}</Warn>)}

          <Section title="How it answers" className="mt-4">
            <div role="radiogroup" aria-label="How it answers">
              {REPLIES.map(([v, title, what]) => (
                <Pick key={v} name={`replies-${bot}`} value={v} checked={replies === v} disabled={busy} hint={what}
                  onChange={() => { setReplies(v); setApplyCmd(false); setDone(null); setErr(null) }}>{title}</Pick>
              ))}
            </div>
          </Section>
          {replies && replies !== 'tool' && <Warn>What it wrote last, also about files or tool output, then reaches everyone who can open the chat.</Warn>}
          {replies === 'text' && cmd && <Warn>Needs the BOT_CMD change below.</Warn>}

          <Section title="An Ollama bot gives up" className="mt-4">
            <ul className="m-0 list-disc pl-[18px] text-xs">{GIVES_UP.map(g => <li key={g}>{g}</li>)}</ul>
          </Section>

          {(state.blocker || state.notes.length > 0 || cmd) && (
            <Section title="Also needed for this bot" className="mt-4 border-t border-line pt-3">
              {state.blocker && <Warn><b>Launch would refuse it:</b> {state.blocker}</Warn>}
              {state.notes.length > 0 && <ul className="m-0 list-disc pl-[18px] text-xs wrap-anywhere">{state.notes.map(n => <li key={n}>{n}</li>)}</ul>}
              {cmd && cmdChoice(cmd)}
              {state.mcpSnippet && (
                <>
                  <div className="mt-2.5 text-xs">For the bot’s .mcp.json (add it by hand, next to what is there):</div>
                  <pre className="mono-sm m-0 mt-1 whitespace-pre-wrap wrap-anywhere">{state.mcpSnippet}</pre>
                </>
              )}
            </Section>
          )}
        </div>
      )}

      {on === 'claude' && was === 'ollama' && (
        <div className="mt-3 text-xs">
          Back to Claude: it runs on your login again, and the provider keys leave the .env.
          <ul className="m-0 mt-1 list-disc pl-[18px] wrap-anywhere">
            <li>BOT_CMD stays as it is. Channels or flags taken out for Ollama do not come back: set them below.</li>
            <li>Its Ollama conversations stay in {state.configDir}; the Claude session will not see them.</li>
          </ul>
          {state.mute && (
            <div data-testid="provider-mute">
              <Warn><b>It will not be able to answer in web chat:</b> BOT_CMD takes its reply tool away (--disallowedTools), and on Claude nothing posts its text instead.{state.mute.cmd ? '' : ' Take mcp__web__reply and mcp__web__react out of that list below.'}</Warn>
              {state.mute.cmd && cmdChoice(state.mute.cmd)}
            </div>
          )}
        </div>
      )}

      {err && <div className="mt-2.5"><ErrorBox error={`Not saved: ${err}`} /></div>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button disabled={busy || !changed || (on === 'ollama' && (!model.trim() || !replies))} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
        <span className="text-[11px] text-faint">{done ?? 'Takes effect when it is restarted from here or with seeyourai bot restart. Until then, also after a crash or a restart by the bot itself, it stays on what it runs on now.'}</span>
      </div>
    </Card>
  )
}
