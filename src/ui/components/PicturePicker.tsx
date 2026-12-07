// "Picture" in a bot's Settings: how the bot is drawn on every page. Three ways: its avatar (a still of it), an
// emoji, or one or two characters, the last two on a colour from a fixed palette. A preview at every size
// shows what it will look like, and Save makes it so (BOT_PICTURE in the bot's declaration; no restart).
// Also the "Give <bot> a face" nudge on a bot's page, which leads here until a picture is chosen.

import { useState, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { botPictureOf, picturesVersion, subscribePictures } from '../bot-identity.ts'
import { botTabHref } from '../bot-tabs.ts'
import { nudgeKey, SUGGESTED_EMOJI } from '../bot-picture.ts'
import { cleanPictureText, isOneEmoji, parsePicture, PICTURE_COLORS, pictureColorOf, type PictureColorId } from '../../lib/bot/picture.ts'
import { BotPicture, type PictureSize } from './BotPicture.tsx'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Section } from './Section.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type Way = 'avatar' | 'emoji' | 'text'
const SIZES: PictureSize[] = ['xs', 'sm', 'md', 'lg']

/** The setting as the picker holds it, as the value BotPicture reads (`avatar`, `emoji:🦊:amber`, `text:GB:teal`). */
function draftValue(way: Way, emoji: string, text: string, color: PictureColorId): string | null {
  if (way === 'avatar') return 'avatar'
  if (way === 'emoji') return isOneEmoji(emoji) ? `emoji:${emoji}:${color}` : null
  const t = cleanPictureText(text)
  return t ? `text:${t}:${color}` : null
}

export function PicturePicker({ bot, onSaved }: { bot: string; onSaved?: () => void }) {
  // A saved choice or a new still re-draws this too.
  useSyncExternalStore(subscribePictures, picturesVersion, picturesVersion)
  const known = parsePicture(botPictureOf(bot)?.picture)
  const ownStill = !!botPictureOf(bot)?.still
  const [way, setWay] = useState<Way>(known?.kind ?? 'avatar')
  const [emoji, setEmoji] = useState(known?.kind === 'emoji' ? known.emoji : '')
  const [text, setText] = useState(known?.kind === 'text' ? known.text : '')
  const [color, setColor] = useState<PictureColorId>(known && known.kind !== 'avatar' ? known.color : pictureColorOf(bot))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const value = draftValue(way, emoji, text, color)
  const save = async (body: Parameters<typeof api.setPicture>[1], said: string) => {
    setBusy(true); setErr(null); setDone(null)
    try {
      await api.setPicture(bot, body)
      await api.bots() // registers it: every picture of the bot on this page redraws
      setDone(said)
      onSaved?.()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const saveDraft = () => {
    if (!value) return
    void save(way === 'avatar' ? { kind: 'avatar' } : way === 'emoji' ? { kind: 'emoji', emoji, color } : { kind: 'text', text: cleanPictureText(text) ?? '', color }, `${bot} has its new picture.`)
  }

  const swatches = (
    <div className="flex flex-col gap-1.5">
      <Label>Background colour</Label>
      <div role="radiogroup" aria-label="Background colour" className="flex flex-wrap gap-1">
        {PICTURE_COLORS.map(c => (
          <button key={c.id} type="button" role="radio" aria-checked={color === c.id} aria-label={c.name} title={c.name} data-color={c.id}
            onClick={() => setColor(c.id)}
            className="grid size-11 place-items-center rounded-full border-0 bg-transparent p-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <span className={`size-8 rounded-full ring-offset-2 ring-offset-background ${color === c.id ? 'ring-2 ring-foreground' : ''}`} style={{ background: c.bg }} />
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <Section title="Picture" className="mb-4" testid="picture-picker" note="how every page draws this bot">
      <Card className="flex flex-col gap-4 p-4">
        <Tabs value={way} onValueChange={v => setWay(v as Way)}>
          <TabsList aria-label="Kind of picture">
            <TabsTrigger value="avatar">Avatar</TabsTrigger>
            <TabsTrigger value="emoji">Emoji</TabsTrigger>
            <TabsTrigger value="text">Letters</TabsTrigger>
          </TabsList>
          <TabsContent value="avatar" className="text-sm text-muted-foreground" data-testid="picture-avatar-about">
            {ownStill
              ? <>A still of {bot}'s own model, the one the Talk page shows.</>
              : <>A still of {bot}'s avatar, the one the Talk page shows: Eye-bot, in the colour worked out from its name, until it has a model of its own (Upload .vrm, under Avatar).</>}
          </TabsContent>
          <TabsContent value="emoji" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`pic-emoji-${bot}`}>One emoji</Label>
              <Input id={`pic-emoji-${bot}`} value={emoji} onChange={e => setEmoji(e.target.value.trim())} placeholder="🦊" inputMode="text" autoComplete="off" aria-invalid={!!emoji && !isOneEmoji(emoji)} className="max-w-32 text-xl" />
              {emoji && !isOneEmoji(emoji) && <span className="text-xs text-destructive">That is not one emoji.</span>}
            </div>
            <div className="flex flex-wrap gap-1" aria-label="Some emoji to tap">
              {SUGGESTED_EMOJI.map(e => (
                <Button key={e} type="button" variant={emoji === e ? 'secondary' : 'outline'} size="icon" className="size-11 text-xl" aria-label={`Use ${e}`} onClick={() => setEmoji(e)}>{e}</Button>
              ))}
            </div>
            {swatches}
          </TabsContent>
          <TabsContent value="text" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`pic-text-${bot}`}>One or two characters</Label>
              <Input id={`pic-text-${bot}`} value={text} onChange={e => setText(e.target.value.trim())} placeholder="GB" maxLength={4} autoComplete="off" aria-invalid={!!text && !cleanPictureText(text)} className="max-w-32 text-xl uppercase" />
              {text && !cleanPictureText(text) && <span className="text-xs text-destructive">Use one or two letters or digits.</span>}
            </div>
            {swatches}
          </TabsContent>
        </Tabs>

        <div className="flex flex-col gap-1.5">
          <Label>Preview</Label>
          <div className="flex items-end gap-4" data-testid="picture-preview">
            {SIZES.map(s => (
              <div key={s} className="flex flex-col items-center gap-1">
                <BotPicture bot={bot} size={s} picture={value ?? ''} emoji="" status={s === 'md' ? 'online' : undefined} />
                <span className="text-[11px] text-faint">{s}</span>
              </div>
            ))}
          </div>
        </div>

        {err && <ErrorBox error={err} />}
        {done && <div className="text-xs text-ok" role="status">{done}</div>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !value} onClick={saveDraft}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button variant="outline" disabled={busy || !known} onClick={() => void save({ kind: 'none' }, `${bot} wears its letters again.`)}>Use the default</Button>
        </div>
      </Card>
    </Section>
  )
}

const dismissed = (bot: string): boolean => { try { return localStorage.getItem(nudgeKey(bot)) === '1' } catch { return false } }

/** "Give <bot> a face": a small card on its page, leading to the picker; put away for good (in this browser) with ×. */
export function PictureNudge({ bot }: { bot: string }) {
  const [off, setOff] = useState(() => dismissed(bot))
  if (off) return null
  const close = () => { try { localStorage.setItem(nudgeKey(bot), '1') } catch { /* not remembered */ } setOff(true) }
  return (
    <Card className="mb-3.5 flex-row items-center gap-3 p-3" data-testid="picture-nudge">
      <BotPicture bot={bot} size="md" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">Give {bot} a face</div>
        <div className="text-xs text-muted-foreground">Pick an avatar, an emoji or two letters, and a colour. It shows wherever {bot} appears.</div>
      </div>
      <Button asChild size="sm"><Link to={botTabHref(bot, 'settings')}>Choose</Link></Button>
      <Button variant="ghost" size="icon" aria-label={`Not now: hide this for ${bot}`} onClick={close}>×</Button>
    </Card>
  )
}
