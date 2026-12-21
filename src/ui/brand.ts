// The brand the page was served with (src/lib/core/brand.ts): the shell puts the pack's public
// fields in a <meta>, and this reads it. With no meta (a test, an older shell) it is the built-in pack's name (brand-default.ts).

import { BRAND_META } from '../lib/core/brand-meta.ts'
import { DEFAULT_BRAND_FIELDS } from '../lib/core/brand-default.ts'

export interface UiBrand {
  id: string
  name: string
  shortName: string
  tagline: string
}

export const DEFAULT_UI_BRAND: UiBrand = DEFAULT_BRAND_FIELDS

/** A name this short leaves the sidebar header looking empty at the usual size, so its mark and name are drawn larger. */
export const SHORT_BRAND_NAME_MAX = 10
export function isShortBrandName(name: string): boolean {
  return name.trim().length <= SHORT_BRAND_NAME_MAX
}

/** The meta's content as a brand; anything unreadable is the default. */
export function parseBrandMeta(content: string | null | undefined): UiBrand {
  if (!content) return DEFAULT_UI_BRAND
  try {
    const o = JSON.parse(content)
    const s = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d)
    const name = s(o.name, DEFAULT_UI_BRAND.name)
    return { id: s(o.id, DEFAULT_UI_BRAND.id), name, shortName: s(o.shortName, name), tagline: typeof o.tagline === 'string' ? o.tagline : DEFAULT_UI_BRAND.tagline }
  } catch {
    return DEFAULT_UI_BRAND
  }
}

let cached: UiBrand | null = null
/** This page's brand. */
export function brand(): UiBrand {
  if (cached) return cached
  const doc = (globalThis as { document?: { querySelector(s: string): { getAttribute(n: string): string | null } | null } }).document
  const el = doc ? doc.querySelector(`meta[name="${BRAND_META}"]`) : null
  cached = parseBrandMeta(el?.getAttribute('content'))
  return cached
}
