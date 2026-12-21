// The brand pack: the product's name, icon and colours, in one folder (brand.json + icon.svg).
// The built-in pack is brand/seeyourai/. SEEYOURAI_BRAND names another: an absolute path to a pack
// folder (it may live outside the repo), or the id of a pack under brand/. Anything missing or
// unreadable falls back to the built-in pack, so a bad path never blanks the dashboard.

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { expandTilde } from './paths.ts'
import { assets } from './assets.ts'
import { DEFAULT_BRAND_FIELDS } from './brand-default.ts'

export interface Brand {
  id: string
  /** The full name: the page title, the wordmark, the manifest. */
  name: string
  /** What fits under an icon. */
  shortName: string
  tagline: string
  /** The command name the installer adds as an alias of `seeyourai` ('seeyourai' = no alias). */
  command: string
  accent: { from: string; to: string }
  primary: { dark: string; light: string }
  /** icon.svg's text: the square app mark. */
  iconSvg: string
  /** icon-small.svg's text, a simpler mark for sizes of 48 px or less; '' when the pack has none. */
  iconSmallSvg: string
}

export const DEFAULT_BRAND_ID = 'seeyourai'
const COLOR = /^#[0-9a-fA-F]{3,8}$/

/** The parts of a pack the page itself needs (what the shell hands to the browser). */
export type BrandPublic = Omit<Brand, 'iconSvg' | 'iconSmallSvg'>

const str = (v: unknown, d: string): string => (typeof v === 'string' && v.trim() ? v.trim() : d)
const color = (v: unknown, d: string): string => (typeof v === 'string' && COLOR.test(v) ? v : d)

const command = (v: unknown): string => (typeof v === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v) ? v : 'seeyourai')

/** A pack's brand.json text (+ icon) as a Brand; fields that are missing or wrong take the base's. */
export function parseBrand(json: string, iconSvg: string, base: Brand | null = null, iconSmallSvg = ''): Brand {
  let o: Record<string, any> = {}
  try { const p = JSON.parse(json); if (p && typeof p === 'object') o = p } catch { /* use the base */ }
  const b = base ?? FALLBACK
  const name = str(o.name, b.name)
  return {
    id: str(o.id, b.id).replace(/[^\w.-]/g, '') || b.id,
    name,
    shortName: str(o.shortName, name),
    tagline: typeof o.tagline === 'string' ? o.tagline.trim() : b.tagline,
    accent: { from: color(o.accent?.from, b.accent.from), to: color(o.accent?.to, b.accent.to) },
    primary: { dark: color(o.primary?.dark, b.primary.dark), light: color(o.primary?.light, b.primary.light) },
    command: command(o.command),
    iconSvg: iconSvg.includes('<svg') ? iconSvg : b.iconSvg,
    iconSmallSvg: iconSmallSvg.includes('<svg') ? iconSmallSvg : '',
  }
}

/** Only used when the built-in pack's own files cannot be read (never in a good checkout or binary). */
const FALLBACK: Brand = {
  ...DEFAULT_BRAND_FIELDS, command: 'seeyourai',
  accent: { from: '#f97316', to: '#ec4899' }, primary: { dark: '#f97316', light: '#c2410c' },
  iconSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#f97316"/></svg>',
  iconSmallSvg: '',
}

/** The pack folder SEEYOURAI_BRAND names, or null for the built-in one. */
export function brandDir(env: Record<string, string | undefined> = process.env): string | null {
  const v = env.SEEYOURAI_BRAND?.trim()
  if (!v || v === DEFAULT_BRAND_ID) return null
  const p = expandTilde(v)
  if (isAbsolute(p)) return p
  if (/^[\w.-]+$/.test(p)) return join(assets().root(), 'brand', p)
  return null
}

const cache = new Map<string, Brand>()

/** The default pack, from the checkout or the binary. */
export async function defaultBrand(): Promise<Brand> {
  const hit = cache.get('')
  if (hit) return hit
  const b = parseBrand(
    await assets().read('brand/seeyourai/brand.json').catch(() => '{}'),
    await assets().read('brand/seeyourai/icon.svg').catch(() => ''),
  )
  cache.set('', b)
  return b
}

/** The active brand pack. Read once per folder; a pack that cannot be read is the built-in one. */
export async function getBrand(env: Record<string, string | undefined> = process.env): Promise<Brand> {
  const base = await defaultBrand()
  const dir = brandDir(env)
  if (!dir) return base
  const hit = cache.get(dir)
  if (hit) return hit
  if (!existsSync(join(dir, 'brand.json'))) return base
  let b = base
  try {
    b = parseBrand(
      readFileSync(join(dir, 'brand.json'), 'utf8'),
      existsSync(join(dir, 'icon.svg')) ? readFileSync(join(dir, 'icon.svg'), 'utf8') : '',
      base,
      existsSync(join(dir, 'icon-small.svg')) ? readFileSync(join(dir, 'icon-small.svg'), 'utf8') : '',
    )
  } catch { /* the built-in pack */ }
  cache.set(dir, b)
  return b
}

export const publicBrand = ({ iconSvg: _icon, iconSmallSvg: _small, ...rest }: Brand): BrandPublic => rest

/** CSS that puts a pack's colours over the built-in ones; '' when they are the same (no visual change). */
export function brandCss(b: Brand, base: Brand): string {
  const out: string[] = []
  const d: string[] = []
  if (b.accent.from !== base.accent.from) d.push(`--accent-from:${b.accent.from}`)
  if (b.accent.to !== base.accent.to) d.push(`--accent-to:${b.accent.to}`)
  if (b.primary.dark !== base.primary.dark) d.push(`--brand:${b.primary.dark}`, `--primary:${b.primary.dark}`)
  if (d.length) out.push(`:root,.dark{${d.join(';')}}`)
  if (b.primary.light !== base.primary.light) out.push(`.light{--brand:${b.primary.light};--primary:${b.primary.light}}`)
  return out.join('\n')
}

/** The active pack, read synchronously (for the CLI's help, which has no await). The built-in pack is not read from disk. */
export function brandSync(env: Record<string, string | undefined> = process.env): Brand {
  const dir = brandDir(env)
  if (!dir || !existsSync(join(dir, 'brand.json'))) return FALLBACK
  try {
    return parseBrand(readFileSync(join(dir, 'brand.json'), 'utf8'), existsSync(join(dir, 'icon.svg')) ? readFileSync(join(dir, 'icon.svg'), 'utf8') : '', FALLBACK, existsSync(join(dir, 'icon-small.svg')) ? readFileSync(join(dir, 'icon-small.svg'), 'utf8') : '')
  } catch {
    return FALLBACK
  }
}

/** The product's name as a person reads it, for text built without an await (notifications, prompts, CLI). */
export const brandName = (env: Record<string, string | undefined> = process.env): string => brandSync(env).name
