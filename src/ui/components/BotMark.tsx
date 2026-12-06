// A bot's mark in a list: its own emoji (BOT_EMOJI) when it has one, else the first letter of its name
// on its colour. The letter exists ONLY here, as the fallback; every place that shows a bot as a tile
// uses this one component, so a bot looks the same on Home, in its block and in the lists.
//
// Why not the 3D avatar (avatar/BotAvatar.tsx): that is a WebGL canvas, one per bot, for the Talk card
// and the avatar panel; a list of bots would hold one GL context per row. A bot on another computer
// has no emoji until its host's list is read (the identity registry, bot-identity.ts); until then, its
// letter on its colour (the colour comes from the name alone, so it is the same on every device).

import type { CSSProperties, ReactNode } from 'react'
import { botColor, botEmoji } from '../bot-identity.ts'

/** What the tile shows for `bot`: its emoji (given, else the registry's), or its first letter. */
export function markOf(bot: string, emoji?: string | null): { emoji: string | null; letter: string } {
  const name = bot.split('@')[0] || bot
  return { emoji: emoji || botEmoji(bot) || null, letter: (name.charAt(0) || '?').toUpperCase() }
}

/**
 * `bot` is the name the page knows it by (`name@host` for a bot on another computer: it keys the colour
 * and the emoji). `size`: md 42px (a list row), sm 28px (beside a name). `children`: what sits on its
 * corner (a status dot).
 */
export function BotMark({ bot, emoji, size = 'md', children }: { bot: string; emoji?: string | null; size?: 'md' | 'sm'; children?: ReactNode }) {
  const m = markOf(bot, emoji)
  const small = size === 'sm' ? 'w-7 h-7 rounded-lg text-[15px]' : ''
  return (
    <span className={m.emoji ? `av ${small}` : `av bg-(--bg-c) text-[#111] ${small}`} style={m.emoji ? undefined : { '--bg-c': botColor(bot) } as CSSProperties} data-testid="bot-mark" data-mark={m.emoji ? 'emoji' : 'letter'} aria-hidden>
      {m.emoji ?? m.letter}
      {children}
    </span>
  )
}
