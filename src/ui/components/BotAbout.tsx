// An agent's About tab: one-line description (BOT_DESCRIPTION in its .env), ## Purpose and
// ## Personality sections from its instruction file (AGENTS.md or CLAUDE.md), and the full
// instruction file editor with conflict detection (hash) and 256 KB read-only guard.

import { useState } from 'react'
import { api, bytes, type AboutSaveBody, type AboutState } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { shortenHomePath } from '../../lib/core/home-path.ts'
import { checkDescription, DESCRIPTION_MAX } from '../../lib/bot/about-description.ts'
import type { LiveBot } from './BotAdmin.tsx'
import { ErrorBox, Loading } from './basics.tsx'
import { Section, SectionStack } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'
import { Input } from './ui/input.tsx'
import { Label } from './ui/label.tsx'
import { Textarea } from './ui/textarea.tsx'

function SectionEditor({ id, title, note, value, placeholder, readOnly, busy, onSave }: {
  id: string
  title: string
  note: string
  value: string
  placeholder: string
  readOnly: boolean
  busy: boolean
  onSave: (next: string) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const current = draft ?? value
  const dirty = draft !== null && draft !== value

  const save = async () => {
    if (await onSave(current)) setDraft(null)
  }

  return (
    <Section title={title} note={note} testid={`about-${id}`}>
      <Card className="flex flex-col gap-3 p-4">
        <Textarea
          id={`about-${id}-input`}
          aria-label={title}
          data-testid={`about-${id}-input`}
          className="min-h-28 w-full min-w-0"
          value={current}
          placeholder={placeholder}
          readOnly={readOnly}
          disabled={busy}
          onChange={e => setDraft(e.target.value)}
        />
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={busy || !dirty}
              data-testid={`about-${id}-save`}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
            {dirty && (
              <Button type="button" variant="outline" disabled={busy} onClick={() => setDraft(null)}>
                Cancel
              </Button>
            )}
          </div>
        )}
      </Card>
    </Section>
  )
}

export function BotAbout({ bot, live, userHome }: { bot: string; live: LiveBot; userHome?: string }) {
  const state = usePoll(() => api.botAbout(bot), 0, [bot])
  const [override, setOverride] = useState<AboutState | null>(null)
  const data = override?.bot === bot ? override : state.data

  const [descDraft, setDescDraft] = useState<string | null>(null)
  const [fullDraft, setFullDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState<string | null>(null)
  const [restarting, setRestarting] = useState(false)
  const [restartedNote, setRestartedNote] = useState<string | null>(null)

  if (state.loading && !data) return <Loading what={`Loading ${bot}…`} />
  if (state.error && !data) return <ErrorBox error={state.error} />
  if (!data) return null

  const inst = data.instructions
  const canEdit = data.canEdit
  const fileReadOnly = !canEdit || inst.tooLarge
  const running = !!(live.state && live.state.state !== 'stopped')

  const descValue = descDraft ?? data.description
  const descCheck = checkDescription(descValue)
  const descNext = descCheck.ok ? (descCheck.description ?? '') : null
  const descDirty = descNext !== null && descNext !== data.description

  const fullValue = fullDraft ?? (inst.content ?? '')
  const fullDirty = fullDraft !== null && fullDraft !== (inst.content ?? '')

  const reload = () => {
    setOverride(null)
    setDescDraft(null)
    setFullDraft(null)
    setErr(null)
    state.reload()
  }

  const runSave = async (what: string, body: AboutSaveBody, note: string): Promise<boolean> => {
    setBusy(what)
    setErr(null)
    setSavedNote(null)
    setRestartedNote(null)
    try {
      const res = await api.saveBotAbout(bot, body)
      setOverride(res)
      setSavedNote(note)
      if (body.kind === 'description') void api.bots()
      return true
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(null)
    }
  }

  const startFresh = async () => {
    setRestarting(true)
    setErr(null)
    setRestartedNote(null)
    try {
      await api.restartBot(bot)
      setRestartedNote('Restarted. It is getting ready.')
      void live.reload()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setRestarting(false)
    }
  }

  const isConflict = err ? /changed since you opened it/i.test(err) : false

  return (
    <SectionStack data-testid="bot-about">
      {!canEdit && (
        <p className="m-0 text-xs text-muted-foreground" data-testid="about-readonly-note">
          Read-only from this device. Full access is required to edit this agent.
        </p>
      )}

      {err && (
        <div className="flex flex-wrap items-center gap-2" data-testid="about-error">
          <div className="min-w-0 flex-1"><ErrorBox error={err} /></div>
          {isConflict && (
            <Button type="button" variant="outline" size="sm" onClick={reload} data-testid="about-reload">
              Reload
            </Button>
          )}
        </div>
      )}

      {savedNote && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-ok" role="status" data-testid="about-saved-note">
          <span>{restartedNote ?? savedNote}</span>
          {running && canEdit && !restartedNote && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={restarting}
              onClick={() => void startFresh()}
              data-testid="about-start-fresh"
            >
              {restarting ? 'Starting fresh…' : 'Start fresh'}
            </Button>
          )}
        </div>
      )}

      <Section title="Description" note="shown under this agent's name" testid="about-description">
        <Card className="flex flex-col gap-3 p-4">
          <form
            className="flex flex-col gap-2"
            onSubmit={e => {
              e.preventDefault()
              if (canEdit && descDirty && descNext !== null) {
                void runSave('description', { kind: 'description', description: descNext }, 'Description saved.')
                  .then(ok => { if (ok) setDescDraft(null) })
              }
            }}
          >
            <Label htmlFor="about-description-input">One-line description</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="about-description-input"
                data-testid="about-description-input"
                className="min-w-0 flex-1 basis-56"
                value={descValue}
                placeholder="What this agent does in one line"
                maxLength={DESCRIPTION_MAX + 20}
                readOnly={!canEdit}
                disabled={busy !== null}
                onChange={e => setDescDraft(e.target.value)}
              />
              {canEdit && (
                <>
                  <Button type="submit" disabled={busy !== null || !descDirty} data-testid="about-description-save">
                    {busy === 'description' ? 'Saving…' : 'Save'}
                  </Button>
                  {descDirty && (
                    <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setDescDraft(null)}>
                      Cancel
                    </Button>
                  )}
                </>
              )}
            </div>
            {!descCheck.ok && <p className="m-0 text-xs text-destructive">{descCheck.error}</p>}
          </form>
        </Card>
      </Section>

      <SectionEditor
        id="purpose"
        title="Purpose"
        note={`## Purpose in ${inst.file}`}
        value={data.instructions.purpose}
        placeholder={inst.tooLarge ? 'File is over 256 KB (read-only)' : 'What this agent is for…'}
        readOnly={fileReadOnly}
        busy={busy !== null}
        onSave={val => {
          if (!inst.hash) return Promise.resolve(false)
          return runSave(
            'purpose',
            { kind: 'section', section: 'purpose', value: val, hash: inst.hash },
            'Saved. A running agent reads it on its next fresh start.',
          ).then(ok => { if (ok) setFullDraft(null); return ok })
        }}
      />

      <SectionEditor
        id="personality"
        title="Personality"
        note={`## Personality in ${inst.file}`}
        value={data.instructions.personality}
        placeholder={inst.tooLarge ? 'File is over 256 KB (read-only)' : 'How this agent communicates and behaves…'}
        readOnly={fileReadOnly}
        busy={busy !== null}
        onSave={val => {
          if (!inst.hash) return Promise.resolve(false)
          return runSave(
            'personality',
            { kind: 'section', section: 'personality', value: val, hash: inst.hash },
            'Saved. A running agent reads it on its next fresh start.',
          ).then(ok => { if (ok) setFullDraft(null); return ok })
        }}
      />

      <Section title="Instructions" note={inst.file} testid="about-instructions">
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" className="font-mono" data-testid="about-instructions-file">{inst.file}</Badge>
            <span className="min-w-0 break-all font-mono" data-testid="about-instructions-path">{shortenHomePath(inst.path, userHome)}</span>
            {inst.exists && <span className="text-faint">({bytes(inst.sizeBytes)})</span>}
            {!inst.exists && <span className="text-faint">(not created yet)</span>}
          </div>

          {inst.tooLarge ? (
            <p className="m-0 text-sm text-muted-foreground" data-testid="about-too-large">
              This file is over 256 KB ({bytes(inst.sizeBytes)}) and is read-only here. Edit it directly on disk.
            </p>
          ) : (
            <>
              <Textarea
                id="about-instructions-input"
                aria-label={`${inst.file} instructions`}
                data-testid="about-instructions-input"
                className="min-h-64 w-full min-w-0 font-mono text-xs"
                value={fullValue}
                placeholder={`# ${bot}\n\n## Purpose\n\n## Personality\n`}
                readOnly={fileReadOnly}
                disabled={busy !== null}
                onChange={e => setFullDraft(e.target.value)}
              />
              {canEdit && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    disabled={busy !== null || !fullDirty}
                    data-testid="about-instructions-save"
                    onClick={() => {
                      if (!inst.hash) return
                      void runSave(
                        'instructions',
                        { kind: 'instructions', content: fullValue, hash: inst.hash },
                        'Saved. A running agent reads it on its next fresh start.',
                      ).then(ok => { if (ok) setFullDraft(null) })
                    }}
                  >
                    {busy === 'instructions' ? 'Saving…' : 'Save'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null || !fullDirty}
                    data-testid="about-instructions-cancel"
                    onClick={() => setFullDraft(null)}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </>
          )}
        </Card>
      </Section>
    </SectionStack>
  )
}
