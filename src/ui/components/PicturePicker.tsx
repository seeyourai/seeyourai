// "Picture" in a bot's Settings: how the bot is drawn on every page. Three ways: its avatar (a still of it), an
// emoji, or one or two characters, the last two on a colour from a fixed palette. A preview at every size
// shows what it will look like, and Save makes it so (BOT_PICTURE in the bot's declaration; no restart).
// Under Avatar: the avatars to choose from as a grid of stills (Eye-bot, the bot's own model when it has one,
// and "Add your own (.vrm)", which opens the upload; the server checks the file, commands/avatar-routes.ts).
// Taking the own model off moves it aside (avatar.vrm.bak). Also the "Give <bot> a face" nudge on a bot's page, which leads here until a picture is chosen.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { botPictureOf, picturesVersion, subscribePictures } from '../bot-identity.ts'
import { botTabHref } from '../bot-tabs.ts'
import { avatarTiles, nudgeKey, removeOwnPrompt, SUGGESTED_EMOJI, WAY_HINTS } from '../bot-picture.ts'
import { hasOwn } from '../avatar/BotAvatar.tsx'
import { ensureOwnStill } from '../avatar/own-still.ts'
import { refreshBots } from '../useBotList.ts'
import { cleanPictureText, initialsOfName, isOneEmoji, parsePicture, PICTURE_COLORS, pictureColorOf, type PictureColorId } from '../../lib/bot/picture.ts'
import { BotPicture, type PictureSize } from './BotPicture.tsx'
import { ErrorBox } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Section } from './Section.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Check } from 'lucide-react'

type Way = 'avatar' | 'emoji' | 'text'
const SIZES: PictureSize[] = ['xs', 'sm', 'md', 'lg']
const WAYS: { way: Way; label: string }[] = [{ way: 'avatar', label: 'Avatar' }, { way: 'emoji', label: 'Emoji' }, { way: 'text', label: 'Letters' }]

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
  // Whether it has a model of its own: from its still at first, then from the daemon.
  const [own, setOwn] = useState(ownStill)
  const input = useRef<HTMLInputElement | null>(null)
  useEffect(() => { let live = true; void hasOwn(bot).then(h => { if (!live) return; setOwn(h); if (h) void ensureOwnStill(bot) /* a model put there by hand has no still yet */ }); return () => { live = false } }, [bot])

  const value = draftValue(way, emoji, text, color)
  const save = async (body: Parameters<typeof api.setPicture>[1], said: string) => {
    setBusy(true); setErr(null); setDone(null)
    try {
      await api.setPicture(bot, body)
      await refreshBots() // registers it and updates every view (sidebar, nudge, Home) at once
      setDone(said)
      onSaved?.()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  /** Their model: stored, a still made of it, and chosen as the picture. */
  const upload = async (file: File) => {
    setBusy(true); setErr(null); setDone(null)
    try {
      const r = await api.setAvatar(bot, file)
      const still = await ensureOwnStill(bot, { force: true })
      await api.setPicture(bot, { kind: 'avatar' })
      await refreshBots() // every picture of the bot redraws at once
      setOwn(true); setWay('avatar')
      setDone(`${file.name} (${(r.size / 1024 / 1024).toFixed(1)} MB) is ${bot}'s avatar now.${still ? '' : ' Its picture elsewhere stays Eye-bot: a still of it could not be made here.'}`)
      onSaved?.()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const removeOwn = async () => {
    if (!window.confirm(removeOwnPrompt(bot))) return
    setBusy(true); setErr(null); setDone(null)
    try {
      const r = await api.resetAvatar(bot)
      await refreshBots().catch(() => null) // its still went aside too: every picture of it redraws as Eye-bot
      setOwn(false)
      setDone(r.moved ? `${bot} wears Eye-bot again; its own model is kept as avatar.vrm.bak.` : `${bot} already wears Eye-bot.`)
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
    <Section title="Picture" className="mb-4" testid="picture-picker" note="how every page draws this agent">
      <Card className="flex flex-col gap-4 p-4">
        <RadioGroup value={way} onValueChange={v => setWay(v as Way)} aria-label="Kind of picture" data-testid="picture-ways" className="grid-cols-3 gap-2">
          {WAYS.map(w => {
            const on = way === w.way
            // Each card shows THIS bot drawn that way: its avatar, an emoji in the chosen colour, its letters.
            const sample = w.way === 'avatar' ? 'avatar' : w.way === 'emoji' ? `emoji:${isOneEmoji(emoji) ? emoji : SUGGESTED_EMOJI[0]}:${color}` : `text:${cleanPictureText(text) ?? initialsOfName(bot, null)}:${color}`
            return (
              <RadioGroupItem key={w.way} value={w.way} data-testid={`way-${w.way}`} aria-label={w.label}
                className={`relative flex min-w-0 flex-col items-center gap-2 rounded-lg border bg-transparent px-1 py-3 text-center ${on ? 'border-foreground bg-muted/40 ring-1 ring-foreground' : 'border-line hover:bg-muted/30'}`}>
                {on && <span aria-hidden data-testid="way-check" className="absolute top-1.5 right-1.5 grid size-4 place-items-center rounded-full bg-foreground text-background"><Check className="size-3" /></span>}
                <BotPicture bot={bot} size="lg" picture={sample} emoji="" still={w.way === 'avatar' ? undefined : null} />
                <span className="text-sm font-medium">{w.label}</span>
              </RadioGroupItem>
            )
          })}
        </RadioGroup>
        <div className="flex flex-col gap-3">
          {way === 'avatar' && <div className="flex flex-col gap-3" data-testid="picture-avatar-about">
            <p className="text-sm text-muted-foreground">{WAY_HINTS.avatar} The Talk page shows the same one; the other pages show a still of it.</p>
            <div role="radiogroup" aria-label="Avatars" data-testid="avatar-grid" className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
              {avatarTiles({ bot, own, avatarChosen: way === 'avatar' }).map(t => t.id === 'add' ? (
                <button key={t.id} type="button" data-testid="avatar-add" disabled={busy} onClick={() => input.current?.click()}
                  className="flex min-h-32 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line bg-transparent p-3 text-center outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50">
                  <span className="grid size-16 place-items-center rounded-full border border-dashed border-line text-2xl text-muted-foreground" aria-hidden>+</span>
                  <span className="text-sm font-medium">{busy ? 'Working…' : t.label}</span>
                  <span className="text-xs text-muted-foreground">{t.note}</span>
                </button>
              ) : (
                <div key={t.id} className="flex flex-col gap-1">
                  <button type="button" role="radio" aria-checked={t.selected} data-testid={`avatar-${t.id}`} disabled={busy}
                    onClick={() => t.id === 'eyebot' && own ? void removeOwn() : setWay('avatar')}
                    className={`flex min-h-32 flex-col items-center justify-center gap-1 rounded-lg border bg-transparent p-3 text-center outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${t.selected ? 'border-foreground ring-1 ring-foreground' : 'border-line'}`}>
                    <BotPicture bot={bot} size="lg" picture="avatar" still={t.id === 'eyebot' ? null : undefined} emoji="" />
                    <span className="text-sm font-medium">{t.label}</span>
                    <span className="text-xs text-muted-foreground">{t.note}</span>
                  </button>
                  {t.id === 'own' && <Button type="button" variant="ghost" size="sm" className="h-auto whitespace-normal py-1.5 text-xs text-muted-foreground" disabled={busy} data-testid="avatar-remove-own" onClick={() => void removeOwn()}>Remove your own model</Button>}
                </div>
              ))}
            </div>
            <input ref={input} type="file" accept=".vrm,model/gltf-binary" hidden data-testid="avatar-file"
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
            <p className="text-xs text-faint">Your own: a <code>.vrm</code> (VRM 1.0) of up to 30 MB. It is shown in its own colours, with {bot}'s name only if it has a <code>NameTag</code> mesh.</p>
          </div>}
          {way === 'emoji' && <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{WAY_HINTS.emoji}</p>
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
          </div>}
          {way === 'text' && <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{WAY_HINTS.text}</p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`pic-text-${bot}`}>One or two characters</Label>
              <Input id={`pic-text-${bot}`} value={text} onChange={e => setText(e.target.value.trim())} placeholder="GB" maxLength={4} autoComplete="off" aria-invalid={!!text && !cleanPictureText(text)} className="max-w-32 text-xl uppercase" />
              {text && !cleanPictureText(text) && <span className="text-xs text-destructive">Use one or two letters or digits.</span>}
            </div>
            {swatches}
          </div>}
        </div>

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
