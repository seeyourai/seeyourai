// "Avatar", in the bot's config: what the talk page shows for this bot, and how to change it.
// The default is Eye-bot in the bot's own colour with its name on the shirt; Upload .vrm puts
// the bot's own model in its folder (avatar.vrm), and Use default moves that aside again
// (avatar.vrm.bak). The server checks the file (commands/avatar-routes.ts).

import { useRef, useState } from 'react'
import { api } from '../api.ts'
import { ErrorBox } from './basics.tsx'
import { avatarStyle, BotAvatar, type AvatarShown } from '../avatar/BotAvatar.tsx'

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
    return `${file.name} (${(r.size / 1024 / 1024).toFixed(1)} MB) is ${bot}'s avatar now.`
  })
  const reset = () => run(async () => {
    const r = await api.resetAvatar(bot)
    return r.moved ? `${bot} wears the default again; its own model is kept as avatar.vrm.bak.` : `${bot} already wears the default.`
  })

  return (
    <div data-testid="avatar-panel" style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
      <div className="mono-sm" style={{ marginBottom: 10 }}>Avatar</div>
      <div className="row" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="avatar-preview" style={avatarStyle(bot)}>
          <BotAvatar key={version} bot={bot} touch onShown={setShown} fallback={<span className="tiny faint">{shown === 'none' ? 'No 3D here' : 'Loading…'}</span>} />
        </div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <div className="small" style={{ marginBottom: 8 }}>
            {shown === 'own' ? <>Its own model: <code>avatar.vrm</code> in the bot's folder.</>
              : shown === 'default' ? <>The default: Eye-bot, in a colour worked out from the name <b>{bot}</b>.</>
                : shown === 'none' ? <>This browser cannot draw it (no WebGL); the talk page shows the orb.</>
                  : <>Loading…</>}
          </div>
          <div className="tiny faint" style={{ marginBottom: 10 }}>
            The talk page shows it. A <code>.vrm</code> (VRM 1.0) of up to 30 MB; it is shown in its own colours, with the bot's name only if it has a <code>NameTag</code> mesh.
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input ref={input} type="file" accept=".vrm,model/gltf-binary" hidden
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
            <button className="btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Working…' : 'Upload .vrm'}</button>
            <button className="btn ghost" disabled={busy} onClick={() => void reset()}>Use default</button>
          </div>
        </div>
      </div>
      {err && <div style={{ marginTop: 10 }}><ErrorBox error={err} /></div>}
      {done && <div className="tiny" style={{ marginTop: 10, color: 'var(--ok, inherit)' }}>{done}</div>}
    </div>
  )
}
