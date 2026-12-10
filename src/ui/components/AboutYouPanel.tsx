// "About you" on the Computers page: the one profile of the owner that every agent reads
// (the brain's about-you.md, commands/about-you-routes.ts). A full-access device can edit it;
// an agent picks the change up at its next start.

import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, type AboutYouInfo } from '../api.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { ErrorBox, Loading } from './basics.tsx'
import { Section } from './Section.tsx'

export function AboutYouPanel() {
  const [info, setInfo] = useState<AboutYouInfo | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [hidden, setHidden] = useState(false)

  const load = useCallback(async () => {
    try { const i = await api.aboutYou(); setInfo(i); setText(i.text); setError(null) } catch (e) {
      if (e instanceof ApiError && e.status === 403) setHidden(true)
      else setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const save = async () => {
    setBusy(true); setError(null); setSaved(false)
    try { const i = await api.setAboutYou(text); setInfo(i); setText(i.text); setSaved(true) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (hidden) return null
  return <AboutYouCard info={info} text={text} error={error} busy={busy} saved={saved} onText={t => { setText(t); setSaved(false) }} onSave={() => void save()} />
}

export interface AboutYouCardProps {
  info: AboutYouInfo | null
  text: string
  error: string | null
  busy: boolean
  saved: boolean
  onText: (t: string) => void
  onSave: () => void
}

export function AboutYouCard({ info, text, error, busy, saved, onText, onSave }: AboutYouCardProps) {
  return (
    <div id="about-you" data-testid="about-you">
      <Section title="About you" note="who you are, shared by every agent">
        <Card className="flex flex-col gap-2.5 p-4">
          {error && <ErrorBox error={error} />}
          {!info && !error && <Loading what="Looking" />}
          {info && (
            <>
              <p className="small muted m-0">Write what every agent should know about you: who you are, your work, your goals. New agents read this instead of asking you again. Agents see changes the next time they start.</p>
              <Textarea value={text} rows={8} placeholder="For example: I am Alex, I run a small bakery..." onChange={e => onText(e.target.value)} data-testid="about-you-text" />
              <div className="flex items-center gap-2"><Button size="sm" disabled={busy} onClick={onSave} data-testid="about-you-save">{busy ? 'Saving' : 'Save'}</Button>{saved && <span className="tiny faint" data-testid="about-you-saved">Saved</span>}</div>
            </>
          )}
        </Card>
      </Section>
    </div>
  )
}
