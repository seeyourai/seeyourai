import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { shots, type Shot } from '../shots.ts'
import { die, guard, mode, type Mode, ours, PORT, REPO, RUN } from './env.ts'
import { up } from './up.ts'
import { startDriver, type Driver, type Note } from './driver.ts'

const names = process.argv.slice(2)
for (const n of names) if (!shots.some(s => s.name === n)) die(`no shot named ${n} (have: ${shots.map(s => s.name).join(', ')})`)
guard()
const ffmpeg = Bun.which('ffmpeg') ?? die('needs ffmpeg'), ffprobe = Bun.which('ffprobe') ?? die('needs ffprobe')
const running = () => fetch(`http://127.0.0.1:${PORT}/healthz`).then(r => r.ok, () => false)

const MEDIA = join(REPO, 'docs/media'), VIDEO = join(REPO, 'examples/demo/out')
mkdirSync(MEDIA, { recursive: true }); mkdirSync(VIDEO, { recursive: true })
const ff = (...args: string[]) => { const p = Bun.spawnSync([ffmpeg, '-v', 'error', '-y', ...args]); if (p.exitCode !== 0) die(`ffmpeg: ${p.stderr.toString()}`) }
/** A shot that changes the bots was taken on this sandbox. */
const USED = join(RUN, 'used')
const kb = (f: string) => `${f.slice(REPO.length + 1)} ${Math.round(statSync(f).size / 1024)} KB`

async function poster(d: Driver, s: Shot, mp4: string, w: number, h: number): Promise<string> {
  const out = join(MEDIA, `${s.name}.webp`), png = join(VIDEO, 'poster.png')
  ff('-ss', String(s.poster ?? 1), '-i', mp4, '-frames:v', '1', png)
  await d.size(w, h, 1.5); await d.blank()
  const uri = `data:image/png;base64,${Buffer.from(await Bun.file(png).arrayBuffer()).toString('base64')}`
  await d.eval(`document.open(); document.write('<body style="margin:0;background:#0a0a0a"><img style="width:100vw;display:block;opacity:.75"><svg viewBox="0 0 100 100" style="position:fixed;left:50%;top:50%;width:130px;transform:translate(-50%,-50%)"><circle cx="50" cy="50" r="46" fill="rgba(10,12,18,.85)" stroke="#fff" stroke-width="3"/><path d="M40 30l32 20-32 20z" fill="#fff"/></svg></body>'); document.close(); document.querySelector('img').src = ${JSON.stringify(uri)}`)
  await d.sleep(600); await d.still(out); rmSync(png)
  return kb(out)
}

/** Clips after each other on one canvas, their notes laid over as captions. */
async function join_(d: Driver, s: Shot): Promise<void> {
  const [w, h] = s.size ?? [1120, 700], mp4 = join(MEDIA, `${s.name}.mp4`)
  const inputs: string[] = [], pre: string[] = [], caps: { from: number; to: number }[] = [], pics: string[] = []
  let at = 0
  for (const [i, p] of s.parts!.entries()) {
    const f = join(VIDEO, `${p}.mp4`)
    if (!existsSync(f)) die(`${s.name} is made of ${p}: record that first`)
    const len = Number(Bun.spawnSync([ffprobe, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).stdout.toString())
    inputs.push('-i', f)
    pre.push(`[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0x0c0e14,setsar=1,fps=20[v${i}]`)
    const notes = await Bun.file(join(VIDEO, `${p}.notes.json`)).json() as Note[]
    for (const [j, n] of notes.entries()) {
      const pic = join(VIDEO, `caption-${pics.length}.png`)
      await d.captionPicture(n.text, pic, w, h)
      pics.push(pic); caps.push({ from: at + n.at, to: at + (notes[j + 1]?.at ?? len) })
    }
    at += len
  }
  const n = s.parts!.length, speed = s.speed ?? 1
  let g = `${pre.join(';')};${pre.map((_, i) => `[v${i}]`).join('')}concat=n=${n}:v=1[c0]`
  caps.forEach((c, i) => { g += `;[c${i}][${n + i}:v]overlay=0:0:enable='between(t,${c.from.toFixed(2)},${c.to.toFixed(2)})'[c${i + 1}]` })
  g += `;[c${caps.length}]setpts=PTS/${speed},fps=20,format=yuv420p[out]`
  ff(...inputs, ...pics.flatMap(p => ['-i', p]), '-filter_complex', g, '-map', '[out]', '-c:v', 'libx264', '-crf', '22', '-preset', 'slow', '-color_range', 'tv', '-movflags', '+faststart', '-an', mp4)
  console.log(`  ${s.name}: ${(at / speed).toFixed(1)} s, ${kb(mp4)}, ${await poster(d, s, mp4, w, h)}`)
}

async function take(d: Driver, s: Shot): Promise<void> {
  if (s.kind === 'joined') return join_(d, s)
  const [w, h] = s.size ?? (s.kind === 'still' ? [1280, 720] : s.page === 'shell' ? [920, 620] : [1120, 700])
  const scale = s.scale ?? (s.kind === 'still' ? 1.5 : 1)
  await d.size(w, h, scale, s.phone)
  if (s.page === 'shell') await d.shell(s.cols, s.rows, s.cwd)
  else await d.go(s.page, s.wait, s.storage)
  if (s.tab) { await d.tab(s.tab, 1600); await d.moveTo(w * 0.62, h * 0.62, 200); if (s.kind === 'still') await d.eval(`document.getElementById('demo-cursor')?.remove()`) }
  if (s.kind === 'still') {
    await s.steps?.(d)
    const f = join(MEDIA, `${s.name}.webp`)
    await d.still(f)
    console.log(`  ${s.name}: ${kb(f)}`)
    return
  }
  await s.before?.(d)
  await d.record(s.name)
  if (s.caption) await d.caption(s.caption)
  await s.steps?.(d)
  const { list, seconds: raw, notes } = await d.stopRecording()
  const speed = s.speed ?? 1, seconds = raw / speed
  const mp4 = join(s.kind === 'tour' ? MEDIA : VIDEO, `${s.name}.mp4`)
  ff('-f', 'concat', '-safe', '0', '-i', list, '-vf', `setpts=PTS/${speed},fps=20,scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos:out_range=tv,format=yuv420p`, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-color_range', 'tv', '-movflags', '+faststart', '-an', mp4)
  await Bun.write(join(VIDEO, `${s.name}.notes.json`), JSON.stringify(notes.map(n => ({ ...n, at: n.at / speed }))))
  const made = [kb(mp4)]
  if (s.kind === 'tour') {
    made.push(await poster(d, s, mp4, w, h))
  } else {
    const gif = join(VIDEO, `${s.name}.gif`)
    ff('-i', mp4, '-vf', `fps=${s.fps ?? 10},scale='min(iw,${s.width ?? 960})':-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${s.colors ?? 128}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, gif)
    made.push(kb(gif))
  }
  console.log(`  ${s.name}: ${seconds.toFixed(1)} s, ${made.join(', ')}`)
}

let d: Driver | null = null, bad = 0
try {
  let fresh: Mode | null = null
  for (const s of shots) {
    if (names.length && !names.includes(s.name)) continue
    const on = s.on ?? 'seeded'
    // Everything: from a fresh sandbox. One shot: on the demo that is running, if any.
    const keep = on === 'seeded' && !s.alone && !existsSync(USED) && ours() && mode() === on && (names.length || fresh === on) && await running()
    if (s.kind === 'joined' ? !ours() : !keep) { await d?.close(); d = null; await up(on); fresh = on }
    d ??= await startDriver()
    const now = d
    await take(now, s).catch(async e => { await now.still(join(VIDEO, 'error.webp')); await now.close(); die(`${s.name}: ${e.message} (see examples/demo/out/error.webp)`) })
    for (const p of now.problems()) { console.error(`  PRIVATE DATA in ${s.name}: ${p}`); bad++ }
    now.forget()
    if (s.alone) writeFileSync(USED, '')
  }
} finally { await d?.close() }
if (bad) die('private data was on screen: do not commit these pictures')
console.log('demo: no home path, host name or address of this machine was on screen. examples/demo/down stops the demo.')
process.exit(0)
