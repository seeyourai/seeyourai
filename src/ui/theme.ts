// The dashboard's theme: System, Light or Dark, chosen per browser (localStorage), Dark until chosen.
//
// <html> carries the class `light` or `dark` (shadcn's class mode; the palettes are in styles.css). It is
// set by THEME_BOOT_SCRIPT, inlined in the page's <head> (commands/static-routes.ts), so the first paint is
// already the right one; this module's applyTheme does the same on a change. With System the class follows
// the browser's prefers-color-scheme, live. The rules (what a stored value means, what a toggle does) are
// pure functions here; the React side is useTheme.ts.

export type ThemeChoice = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

export const THEME_KEY = 'sya:theme'
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark']
export const DEFAULT_CHOICE: ThemeChoice = 'dark'

/** The status bar / address bar colour of each theme (the page's --bg). */
export const THEME_COLORS: Record<Theme, string> = { dark: '#0a0a0a', light: '#f5f5f6' }

/** A stored value as a choice: anything unknown (or nothing) is the default, Dark. */
export const parseChoice = (v: string | null | undefined): ThemeChoice =>
  v === 'system' || v === 'light' || v === 'dark' ? v : DEFAULT_CHOICE

/** The theme a choice shows, given whether the system is set to dark. */
export const resolveTheme = (choice: ThemeChoice, systemDark: boolean): Theme =>
  choice === 'system' ? (systemDark ? 'dark' : 'light') : choice

/** What the quick toggle picks: the other one of what is showing now (so it always does something visible). */
export const oppositeTheme = (shown: Theme): Theme => (shown === 'dark' ? 'light' : 'dark')

interface KVLike { get(key: string): string | null; set(key: string, value: string): void }
export const readChoice = (kv: KVLike): ThemeChoice => parseChoice(kv.get(THEME_KEY))
export const writeChoice = (kv: KVLike, c: ThemeChoice): void => kv.set(THEME_KEY, c)

/** Put a theme on a document: the class on <html>, and the colour the browser draws around the page. */
export interface ThemeDoc {
  documentElement: { classList: { remove(...c: string[]): void; add(c: string): void }; style: { colorScheme: string } }
  querySelector(sel: string): { setAttribute(name: string, value: string): void } | null
}
export function applyTheme(doc: ThemeDoc, theme: Theme): void {
  const root = doc.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(theme)
  root.style.colorScheme = theme
  doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme])
}

/** Runs in <head>, before anything paints. Plain ES5-ish on purpose: it must not depend on the bundle, and it
 *  never throws (a blocked localStorage means the default, Dark). Keep it in step with parseChoice/applyTheme. */
export const THEME_BOOT_SCRIPT = `(function(){try{var c=null;try{c=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}
if(c!=="system"&&c!=="light"&&c!=="dark")c=${JSON.stringify(DEFAULT_CHOICE)};
var t=c==="system"?(window.matchMedia&&matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):c;
var r=document.documentElement;r.classList.remove("light","dark");r.classList.add(t);r.style.colorScheme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="light"?${JSON.stringify(THEME_COLORS.light)}:${JSON.stringify(THEME_COLORS.dark)});
}catch(e){}})();`
