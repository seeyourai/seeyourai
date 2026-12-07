// "Avatar", in the bot's config: what the talk page shows for this bot, and how to change it.
// The default is Eye-bot in the bot's own colour with its name on the shirt; Upload .vrm puts
// the bot's own model in its folder (avatar.vrm), and Use default moves that aside again
// (avatar.vrm.bak). The server checks the file (commands/avatar-routes.ts). After an upload the
// page draws a still of the new model and sends it (avatar/own-still.ts): the picture every other
// page shows for the bot.

import { useRef, useState } from 'react'
import { api } from '../api.ts'
import { ErrorBox } from './basics.tsx'
import { avatarStyle, BotAvatar, type AvatarShown } from '../avatar/BotAvatar.tsx'
import { ensureOwnStill } from '../avatar/own-still.ts'

export function AvatarPanel({ bot }: { bot: string }) {
  const [shown, setShown] = useState<AvatarShown | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  /** Bumped after a change, so the preview loads again. */
  const [version, setVersion] = useState(0)
  const input = useRef<HTMLInputElement | null>(null)

  const run = async (what: () => Promise<string>) => {
    setBusy(true); setErr(null); setDone(null)
    try {
      setDone(await what())
      setShown(null)
      setVersion(v => v + 1)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const upload = (file: File) => run(async () => {
    const r = await api.setAvatar(bot, file)
    // Its picture everywhere else: a still of the new model.
    const still = await ensureOwnStill(bot, { force: true })
    return `${file.name} (${(r.size / 1024 / 1024).toFixed(1)} MB) is ${bot}'s avatar now.${still ? '' : ' Its picture elsewhere stays Eye-bot: a still of it could not be made here.'}`
  })
  const reset = () => run(async () => {
    const r = await api.resetAvatar(bot)
    await api.bots().catch(() => null) // its still went aside too: every picture of it redraws as Eye-bot
    return r.moved ? `${bot} wears the default again; its own model is kept as avatar.vrm.bak.` : `${bot} already wears the default.`
  })

  return (
    <div data-testid="avatar-panel" className="border border-line rounded-[8px] p-3 mb-3">
      <div className="mono-sm mb-2.5">Avatar</div>
      <div className="row gap-4 items-center flex-wrap">
        <div className="avatar-preview" style={avatarStyle(bot)}>
          <BotAvatar key={version} bot={bot} touch onShown={setShown} fallback={<span className="tiny faint">{shown === 'none' ? 'No 3D here' : 'Loading…'}</span>} />
        </div>
        <div className="flex-[1_1_220px] min-w-0">
          <div className="small mb-2">
            {shown === 'own' ? <>Its own model: <code>avatar.vrm</code> in the bot's folder.</>
              : shown === 'default' ? <>The default: Eye-bot, in a colour worked out from the name <b>{bot}</b>.</>
                : shown === 'none' ? <>This browser cannot draw it (no WebGL); the talk page shows the orb.</>
                  : <>Loading…</>}
          </div>
          <div className="tiny faint mb-2.5">
            The talk page shows it, and every other page a still of it when it is the bot's picture. A <code>.vrm</code> (VRM 1.0) of up to 30 MB; it is shown in its own colours, with the bot's name only if it has a <code>NameTag</code> mesh.
          </div>
          <div className="row gap-2">
            <input ref={input} type="file" accept=".vrm,model/gltf-binary" hidden
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
            <button className="btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Working…' : 'Upload .vrm'}</button>
            <button className="btn ghost" disabled={busy} onClick={() => void reset()}>Use default</button>
          </div>
        </div>
      </div>
      {err && <div className="mt-2.5"><ErrorBox error={err} /></div>}
      {done && <div className="tiny mt-2.5 text-ok">{done}</div>}
    </div>
  )
}
