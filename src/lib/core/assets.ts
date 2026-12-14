// The files the harness reads while it runs, named by their path in this repository: the
// dashboard's page and styles, the skills a new bot gets, the service templates, the speech
// worker. Every such read goes through here, so there is one answer to "where is it?":
//
//   run from a checkout (bun src/cli.ts)   the file in the checkout.
//   a compiled binary (scripts/build.ts)   the copy built into the binary. Where something needs
//                                           a real file (python runs the speech worker, skills are
//                                           copied into a bot, a service file is rendered from a
//                                           template), all of them are written out once, to
//                                           <home>/runtime/<build>/, in the same layout as the
//                                           checkout. That folder is then the harness folder.
//
// The binary also starts what a checkout starts with bun: its channel servers and its own
// commands (see channelServerSpec in lib/channels/channel-setup.ts, and launcherOf below).

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { defaultHarnessHome } from './harness-home.ts'
import { isCompiledPath } from './harness-root.ts'
import { expandTilde } from './paths.ts'
import { markCurrent } from './runtime-current.ts'

/** What a compiled binary carries: written by scripts/build.ts into the binary's entry point. */
export interface EmbeddedAssets {
  /** The release version it was built from (src/lib/core/release-version.ts). */
  version: string
  /** The version and a hash of the files: names its runtime folder, so two builds never share one. */
  build: string
  /** Repository path → where Bun keeps that file inside the binary. */
  files: Record<string, string>
  /** Repository paths written out executable. */
  executable: string[]
  /** The talk SDK's source hash at build time (app-api.ts), when the build could tell. */
  talkSdkSources?: string | null
}

/** The dashboard's JavaScript, built at release time. Only a binary has it; a checkout builds it on first request. */
export const UI_BUNDLE = 'ui-bundle/next.js'
/** The dashboard's Tailwind utility classes (src/ui/tailwind.css), built the same way: the classes src/ui/** uses, and no others. */
export const UI_CSS = 'ui-bundle/next.css'
/** The talk page's 3D renderer (the buddy SDK's three.js entry, three inside), built the same way: loaded only where an avatar is shown. */
export const BUDDY_BUNDLE = 'ui-bundle/buddy.js'
/** The agent canvas's A2UI renderer (ui/canvas/a2ui-entry.tsx, React and @a2ui inside), built the same way: loaded only when a canvas holds A2UI. */
export const CANVAS_BUNDLE = 'ui-bundle/canvas.js'
/** The syntax highlighter for code blocks (ui/highlight-entry.ts, highlight.js with a few languages inside), built the same way: loaded the first time a code block names a language. */
export const HIGHLIGHT_BUNDLE = 'ui-bundle/highlight.js'
/** The Terminal page's terminal (ui/xterm-entry.ts, xterm.js inside), built the same way: loaded only when a terminal is shown. */
export const XTERM_BUNDLE = 'ui-bundle/xterm.js'
/** The default avatar, Eye-bot (examples/buddies/eyebot/make.ts), built the same way. */
export const EYEBOT_VRM = 'ui-bundle/eyebot.vrm'
/** Eye-bot as a still in 24 colours side by side, the small picture of a bot (src/ui/bot-picture.ts). Made by tools/media/bot-stills.ts and committed. */
export const EYEBOT_STILLS = 'src/ui/assets/eyebot-stills.webp'

/**
 * What a binary carries, besides UI_BUNDLE: files, and folders taken whole. Something read at
 * run time that is not listed here works from a checkout and fails in a binary; a test reads
 * every assets() call in src/ and checks that its path is covered.
 */
export const EMBEDDED_PATHS: readonly string[] = [
  'VERSION',
  '.agents/skills', // copied into every bot
  'src/templates/services', // a bot's launchd/systemd file; install.sh's dashboard service
  'src/lib/voice/kokoro-worker.py', // run by python
  'src/ui/styles.css',
  'src/ui/sw.js',
  'brand/seeyourai', // the default brand pack: name, colours, icon (src/lib/core/brand.ts)
  'src/ui/qr.ts',
  'src/ui/assets/eyebot-stills.webp', // the small pictures of a bot's avatar (EYEBOT_STILLS)
  'packages/talk-sdk/src/react/ui.css',
  'channels/buzz/plugin', // the Buzz plugin seeyourai writes for Buzz to add, and its picture renderer (lib/buzz/plugin.ts)
  'channels/telegram/UPSTREAM.md', // doctor compares Claude Code's copy of the plugin with our base
]

/** The checkout this file is in. Meaningless inside a compiled binary. */
export const SOURCE_ROOT = join(import.meta.dir, '..', '..', '..')

/** This process is a compiled binary: the path that runs it again. null when bun runs the source. */
export function compiledBinary(): string | null {
  return isCompiledPath(import.meta.path) ? process.execPath : null
}

/** The `seeyourai` command of a harness folder: this binary, when it is one; else the folder's launcher. */
export function launcherOf(harnessDir: string): string {
  return compiledBinary() ?? join(harnessDir, 'bin', 'seeyourai')
}

export interface Assets {
  /** Is there such a file? */
  has(rel: string): boolean
  /** Its text. Throws when there is none. */
  read(rel: string): Promise<string>
  /** Its bytes. Throws when there is none. */
  bytes(rel: string): Promise<Uint8Array>
  /** A real file on disk (written out first, in a binary). */
  path(rel: string): string
  /** The folder where every path resolves: the checkout, or the binary's runtime folder. */
  root(): string
  /** What the binary was built as; null from a checkout. */
  build(): EmbeddedAssets | null
}

export interface AssetOpts {
  /** The binary's files; null = run from a checkout. */
  embedded: EmbeddedAssets | null
  /** The checkout, when there is no binary. */
  sourceRoot?: string
  /** The harness home, where a binary writes its files out. Read at first use when not given. */
  home?: () => string
}

const harnessHome = () => expandTilde(process.env.SEEYOURAI_HOME || defaultHarnessHome())

export function createAssets(o: AssetOpts): Assets {
  const src = o.sourceRoot ?? SOURCE_ROOT
  const e = o.embedded
  let written: string | null = null
  const root = () => (e ? (written ??= writeOut(e, (o.home ?? harnessHome)())) : src)
  /** Where a file is read from: the checkout, or inside the binary. */
  const where = (rel: string) => {
    if (!e) return join(src, rel)
    const at = e.files[rel]
    if (!at) throw new Error(`${rel} is not in this build of seeyourai`)
    return at
  }
  return {
    has: rel => (e ? rel in e.files : existsSync(join(src, rel))),
    read: async rel => readFile(where(rel), 'utf8'),
    bytes: async rel => new Uint8Array(await readFile(where(rel))),
    path: rel => join(root(), rel),
    root,
    build: () => e,
  }
}

/**
 * The binary's files under <home>/runtime/<build>/, written once. A folder that is there is
 * complete: it is written beside it and renamed into place, so a second process starting at
 * the same moment finds either nothing or all of it.
 */
export function writeOut(e: EmbeddedAssets, home: string): string {
  const dir = join(home, 'runtime', e.build)
  const done = join(dir, '.complete')
  if (existsSync(done)) {
    markCurrent(home, e.build)
    return dir
  }
  const tmp = `${dir}.part-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    for (const [rel, at] of Object.entries(e.files)) {
      const to = join(tmp, rel)
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, readFileSync(at))
      if (e.executable.includes(rel)) chmodSync(to, 0o755)
    }
    writeFileSync(join(tmp, '.complete'), `${e.build}\n`)
    // Left half-made by something that is not this code: replaced.
    if (existsSync(dir) && !existsSync(done)) rmSync(dir, { recursive: true, force: true })
    try {
      renameSync(tmp, dir)
    } catch (err) {
      if (!existsSync(done)) throw err // not another process that got there first
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  markCurrent(home, e.build)
  return dir
}

let current: Assets = createAssets({ embedded: null })

/** Called once, first, by a compiled binary's entry point (scripts/build.ts writes it). */
export function useEmbeddedAssets(e: EmbeddedAssets): void {
  current = createAssets({ embedded: e })
}

/** The harness's files for this process. */
export const assets = (): Assets => current
