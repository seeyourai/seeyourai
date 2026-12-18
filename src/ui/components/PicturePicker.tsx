// "Picture" in a bot's Settings: how the bot is drawn on every page. Three ways: its avatar (a still of it, or a
// still picture the owner uploaded), an emoji, or one or two characters, the last two on a colour from a fixed
// palette. A preview at every size shows what it will look like, and Save makes it so (BOT_PICTURE in the bot's
// declaration; no restart). Under Avatar: Eye-bot, the bot's own model when it has one, "Your image" when one
// has been uploaded, "Add your own (.vrm)" and "Add an image". The server checks both files
// (commands/avatar-routes.ts). Taking the own model off moves it aside (avatar.vrm.bak). Also the "Give <bot>
// a face" nudge on a bot's page, which leads here until a picture is chosen.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '../api.ts'
import { botPictureOf, picturesVersion, subscribePictures } from '../bot-identity.ts'
import { botTabHref } from '../bot-tabs.ts'
import { ASK_HOLD_MS, avatarTiles, chooseState, letItChooseMessage, nudgeKey, removeOwnPrompt, SUGGESTED_EMOJI, WAY_HINTS } from '../bot-picture.ts'
import { hasOwn } from '../avatar/BotAvatar.tsx'
import { ensureOwnStill } from '../avatar/own-still.ts'
import { refreshBots } from '../useBotList.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { cleanPictureText, initialsOfName, isOneEmoji, MAX_PICTURE_IMAGE_BYTES, parsePicture, PICTURE_COLORS, pictureColorOf, type PictureColorId } from '../../lib/bot/picture.ts'
import { hasPictureImage, pictureImageUrl, preparePictureImage } from '../picture-image.ts'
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
import { THREAD } from '../../../packages/talk-sdk/src/browser/conversation.ts'

type Way = 'avatar' | 'emoji' | 'text'
type Face = 'character' | 'image'
const SIZES: PictureSize[] = ['xs', 'sm', 'md', 'lg']
const WAYS: { way: Way; label: string }[] = [{ way: 'avatar', label: 'Avatar' }, { way: 'emoji', label: 'Emoji' }, { way: 'text', label: 'Letters' }]

/** The setting as the picker holds it, as the value BotPicture reads (`avatar`, `image`, `emoji:🦊:amber`, `text:GB:teal`). */
function draftValue(way: Way, face: Face, hasImage: boolean, emoji: string, text: string, color: PictureColorId): string | null {
  if (way === 'avatar') return face === 'image' ? (hasImage ? 'image' : null) : 'avatar'
  if (way === 'emoji') return isOneEmoji(emoji) ? `emoji:${emoji}:${color}` : null
  const t = cleanPictureText(text)
  return t ? `text:${t}:${color}` : null
}

/** `agent` (whether it is running) turns on "Let it choose"; without it the button is not drawn. */
export function PicturePicker({ bot, onSaved, agent }: { bot: string; onSaved?: () => void; agent?: { running: boolean } }) {
  // A saved choice or a new still re-draws this too.
  useSyncExternalStore(subscribePictures, picturesVersion, picturesVersion)
  const known = parsePicture(botPictureOf(bot)?.picture)
  const listedStill = botPictureOf(bot)?.still
  // An image picture's version is that same still. It is not a sign that a model was uploaded.
  const [way, setWay] = useState<Way>(known?.kind === 'emoji' || known?.kind === 'text' ? known.kind : 'avatar')
  const [face, setFace] = useState<Face>(known?.kind === 'image' ? 'image' : 'character')
  const [emoji, setEmoji] = useState(known?.kind === 'emoji' ? known.emoji : '')
  const [text, setText] = useState(known?.kind === 'text' ? known.text : '')
  const [color, setColor] = useState<PictureColorId>(known && (known.kind === 'emoji' || known.kind === 'text') ? known.color : pictureColorOf(bot))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [own, setOwn] = useState(known?.kind !== 'image' && !!listedStill)
  const [hasImage, setHasImage] = useState(known?.kind === 'image')
  const [imageVersion, setImageVersion] = useState(known?.kind === 'image' ? (listedStill ?? '') : '')
  // "Let it choose": the picture setting when it was asked; null = not asked. A new setting after that is the agent's choice.
  const [askedFrom, setAskedFrom] = useState<string | null>(null)
  const [askErr, setAskErr] = useState<string | null>(null)
  const current = botPictureOf(bot)?.picture ?? ''
  const choose = agent ? chooseState({ bot, running: agent.running, askedFrom, current }) : null
  useEffect(() => {
    if (askedFrom === null || current === askedFrom) return
    const k = parsePicture(current)
    if (k?.kind === 'emoji' || k?.kind === 'text') { setWay(k.kind); setColor(k.color); if (k.kind === 'emoji') setEmoji(k.emoji); else setText(k.text) } else if (k) { setWay('avatar'); setFace(k.kind === 'image' ? 'image' : 'character') }
  }, [current, askedFrom])
  useEffect(() => {
    if (askedFrom === null || current !== askedFrom) return
    const t = setTimeout(() => setAskedFrom(null), ASK_HOLD_MS)
    return () => clearTimeout(t)
  }, [current, askedFrom])
  const askToChoose = () => {
    if (askedFrom !== null && current === askedFrom) return // one is pending
    setAskErr(null); setAskedFrom(current)
    api.chatSend(bot, THREAD, letItChooseMessage(), undefined, 'picture picker').catch(e => { setAskedFrom(null); setAskErr(e instanceof Error ? e.message : String(e)) })
  }
  const input = useRef<HTMLInputElement | null>(null)
  const imageInput = useRef<HTMLInputElement | null>(null)
  useEffect(() => { let live = true; void hasOwn(bot).then(h => { if (!live) return; setOwn(h); if (h) void ensureOwnStill(bot) /* a model put there by hand has no still yet */ }); return () => { live = false } }, [bot])
  useEffect(() => { let live = true; void hasPictureImage(bot).then(h => { if (live && h) setHasImage(true) }); return () => { live = false } }, [bot])

  const value = draftValue(way, face, hasImage, emoji, text, color)
  const photo = known?.kind === 'image'
  const imagePreview = photo ? pictureImageUrl(bot, imageVersion) : undefined
  const save = async (body: Parameters<typeof api.setPicture>[1], said: string) => {
    setBusy(true); setErr(null); setDone(null); setAskedFrom(null) // their own pick is not the agent's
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
    setBusy(true); setErr(null); setDone(null); setAskedFrom(null)
    try {
      const r = await api.setAvatar(bot, file)
      const still = await ensureOwnStill(bot, { force: true })
      await api.setPicture(bot, { kind: 'avatar' })
      await refreshBots() // every picture of the bot redraws at once
      setOwn(true); setWay('avatar'); setFace('character')
      setDone(`${file.name} (${(r.size / 1024 / 1024).toFixed(1)} MB) is ${bot}'s avatar now.${still ? '' : ' Its picture elsewhere stays Eye-bot: a still of it could not be made here.'}`)
      onSaved?.()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  /** A still JPG, PNG or WebP: shrunk here, stored, and chosen as the picture. */
  const uploadImage = async (file: File) => {
    setBusy(true); setErr(null); setDone(null); setAskedFrom(null)
    try {
      const blob = await preparePictureImage(file)
      const r = await api.setPictureImage(bot, blob)
      await api.setPicture(bot, { kind: 'image' })
      await refreshBots()
      setHasImage(true); setImageVersion(r.version); setWay('avatar'); setFace('image')
      setDone(`${file.name} is ${bot}'s picture now.`)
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
    const body = way === 'avatar' ? (face === 'image' ? { kind: 'image' as const } : { kind: 'avatar' as const }) : way === 'emoji' ? { kind: 'emoji' as const, emoji, color } : { kind: 'text' as const, text: cleanPictureText(text) ?? '', color }
    void save(body, `${bot} has its new picture.`)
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
                <BotPicture bot={bot} size="lg" picture={sample} emoji="" still={w.way === 'avatar' && !photo ? undefined : null} />
                <span className="text-sm font-medium">{w.label}</span>
              </RadioGroupItem>
            )
          })}
        </RadioGroup>
        <div className="flex flex-col gap-3">
          {way === 'avatar' && <div className="flex flex-col gap-3" data-testid="picture-avatar-about">
            <p className="text-sm text-muted-foreground">{WAY_HINTS.avatar} The Talk page shows the same one.</p>
            <div role="radiogroup" aria-label="Avatars" data-testid="avatar-grid" className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
              {avatarTiles({ bot, own, avatarChosen: way === 'avatar' && face !== 'image' }).filter(t => t.id !== 'add').map(t => (
                <div key={t.id} className="flex flex-col gap-1">
                  <Button type="button" variant="outline" role="radio" aria-checked={t.selected} data-testid={`avatar-${t.id}`} disabled={busy}
                    onClick={() => { setFace('character'); if (t.id === 'eyebot' && own) void removeOwn(); else setWay('avatar') }}
                    className={`h-auto min-h-32 flex-col justify-center gap-1 rounded-lg bg-transparent p-3 text-center font-normal whitespace-normal ${t.selected ? 'border-foreground ring-1 ring-foreground' : 'border-line'}`}>
                    <BotPicture bot={bot} size="lg" picture="avatar" still={t.id === 'eyebot' || photo ? null : undefined} emoji="" />
                    <span className="text-sm font-medium">{t.label}</span>
                    <span className="text-xs text-muted-foreground">{t.note}</span>
                  </Button>
                  {t.id === 'own' && <Button type="button" variant="ghost" size="sm" className="h-auto whitespace-normal py-1.5 text-xs text-muted-foreground" disabled={busy} data-testid="avatar-remove-own" onClick={() => void removeOwn()}>Remove your own model</Button>}
                </div>
              ))}
              {hasImage && (
                <Button type="button" variant="outline" role="radio" aria-checked={way === 'avatar' && face === 'image'} data-testid="picture-image" disabled={busy}
                  onClick={() => { setWay('avatar'); setFace('image') }}
                  className={`h-auto min-h-32 flex-col justify-center gap-1 rounded-lg bg-transparent p-3 text-center font-normal whitespace-normal ${way === 'avatar' && face === 'image' ? 'border-foreground ring-1 ring-foreground' : 'border-line'}`}>
                  <BotPicture bot={bot} size="lg" picture="image" still={null} emoji="" imageSrc={imagePreview} />
                  <span className="text-sm font-medium">Your image</span>
                  <span className="text-xs text-muted-foreground">A still picture</span>
                </Button>
              )}
              <Button type="button" variant="outline" data-testid="avatar-add" disabled={busy} onClick={() => input.current?.click()}
                className="h-auto min-h-32 flex-col justify-center gap-1 rounded-lg bg-transparent p-3 text-center font-normal whitespace-normal border-dashed border-line hover:bg-muted/40">
                <span className="grid size-16 place-items-center rounded-full border border-dashed border-line text-2xl text-muted-foreground" aria-hidden>+</span>
                <span className="text-sm font-medium">{busy ? 'Working…' : 'Add your own (.vrm)'}</span>
                <span className="text-xs text-muted-foreground">{own ? 'Replace your model' : 'Upload a model'}</span>
              </Button>
              <Button type="button" variant="outline" data-testid="picture-image-add" disabled={busy} onClick={() => imageInput.current?.click()}
                className="h-auto min-h-32 flex-col justify-center gap-1 rounded-lg bg-transparent p-3 text-center font-normal whitespace-normal border-dashed border-line hover:bg-muted/40">
                <span className="grid size-16 place-items-center rounded-full border border-dashed border-line text-2xl text-muted-foreground" aria-hidden>+</span>
                <span className="text-sm font-medium">{busy ? 'Working…' : 'Add an image'}</span>
                <span className="text-xs text-muted-foreground">{hasImage ? 'Replace the picture' : 'JPG, PNG or WebP'}</span>
              </Button>
            </div>
            <input ref={input} type="file" accept=".vrm,model/gltf-binary" hidden data-testid="avatar-file"
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
            <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden data-testid="picture-image-file"
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void uploadImage(f) }} />
            <p className="text-xs text-faint">Your own: a <code>.vrm</code> (VRM 1.0) of up to 30 MB. It is shown in its own colours, with {bot}'s name only if it has a <code>NameTag</code> mesh. Or a still JPG, PNG or WebP of up to {MAX_PICTURE_IMAGE_BYTES / (1024 * 1024)} MB, cropped to the same circle everywhere, including the Talk page.</p>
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
                <BotPicture bot={bot} size={s} picture={value ?? ''} emoji="" still={value === 'image' ? null : undefined} imageSrc={value === 'image' ? imagePreview : undefined} status={s === 'md' ? 'online' : undefined} />
                <span className="text-xs text-faint">{s}</span>
              </div>
            ))}
          </div>
        </div>

        {err && <ErrorBox error={err} />}
        {done && <div className="text-xs text-ok" role="status">{done}</div>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !value} onClick={saveDraft}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button variant="outline" disabled={busy || !known} onClick={() => void save({ kind: 'none' }, `${bot} wears its letters again.`)}>Use the default</Button>
          {choose && <Button variant="outline" data-testid="let-it-choose" disabled={busy || choose.kind === 'unavailable' || choose.kind === 'asked'} onClick={askToChoose}>Let it choose</Button>}
        </div>
        {choose && choose.kind !== 'ready' && <div className={`text-xs ${choose.kind === 'chose' ? 'text-ok' : 'text-muted-foreground'}`} role="status" data-testid="let-it-choose-note">{choose.kind === 'unavailable' ? choose.why : choose.text}</div>}
        {askErr && <ErrorBox error={askErr} />}
      </Card>
    </Section>
  )
}

const dismissed = (bot: string): boolean => { try { return localStorage.getItem(nudgeKey(bot)) === '1' } catch { return false } }

/** "Give <bot> a face": a small card on its page, leading to the picker; put away for good (in this browser) with ×. */
export function PictureNudge({ bot }: { bot: string }) {
  const [off, setOff] = useState(() => dismissed(bot))
  const label = useBotLabel(bot, bot)
  if (off) return null
  const close = () => { try { localStorage.setItem(nudgeKey(bot), '1') } catch { /* not remembered */ } setOff(true) }
  return (
    <Card className="mb-3.5 flex-row items-center gap-3 p-3" data-testid="picture-nudge">
      <BotPicture bot={bot} size="md" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">Give {label} a face</div>
        <div className="text-xs text-muted-foreground">Pick an avatar, an emoji or two letters, and a colour. It shows wherever {label} appears.</div>
      </div>
      <Button asChild size="sm"><Link to={botTabHref(bot, 'settings')}>Choose</Link></Button>
      <Button variant="ghost" size="icon" aria-label={`Not now: hide this for ${label}`} onClick={close}>×</Button>
    </Card>
  )
}
