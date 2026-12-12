// An agent's full history (SYA-609), read-only: one timeline across its web chat threads, Telegram,
// mail, schedules and its Claude Code work sessions, newest last, a page at a time.
//
//   GET /api/bot/<bot>/history?before=<cursor>&limit=<n>&q=<text>
//     → { bot, items (oldest first), cursor (for the next, older page; null = none), more, partial }
//
// Its work sessions are more than its chat: Full access on this computer only (the scope policy keeps
// Chat-only and No-terminal devices out), never another computer relaying, and an agent on another
// computer is read on that computer's own dashboard. Nothing is written; see lib/bot/full-history*.ts.

import { readFile } from 'node:fs/promises'
import { botEnvPath, botsDirOf, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { declaredProjectsRoot } from '../lib/bot/provider.ts'
import { telegramStateDirOf } from '../lib/bot/config.ts'
import { BOT_ID_KEY } from '../lib/bot/bot-id.ts'
import { projectsRoot } from '../lib/claude/transcript.ts'
import { resolveTelegramPeople, type ChannelItem } from '../lib/claude/channel-activity.ts'
import { readTelegramLog } from '../lib/channels/telegram-log.ts'
import { resolveOperator } from '../lib/channels/operator.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import {
  capText, decodeCursor, encodeCursor, HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX, normalizeQuery, type HistoryItem,
} from '../lib/bot/full-history.ts'
import {
  gatherHistoryFilled, listSource, transcriptFolders, transcriptSources, webThreadSources, type HistorySourceSpec,
} from '../lib/bot/full-history-read.ts'
import { HIDDEN_THREADS, threadsDir } from './chat.ts'
import { errorText, homeOf, knownBots, no, nostore, requireFull, type RouteCtx } from './route-kit.ts'

export interface HistoryOpts {
  botsDir?: string
  seeyouraiHome?: string
  /** Claude Code's projects root (tests use their own). Default: the user's. */
  projectsRoot?: string
}

const HISTORY_RE = /^\/api\/bot\/([^/]+)\/history$/
const BOT_RE = /^[A-Za-z0-9._-]+$/

export async function historyRoutes(req: Request, url: URL, ctx: RouteCtx, o: HistoryOpts): Promise<Response | null> {
  const m = HISTORY_RE.exec(url.pathname)
  if (!m) return null
  // Never for another computer: not relayed through here, and not read for one.
  if (ctx.via === 'host' || ctx.access === 'host') return no('an agent\'s history is read on its own computer\'s dashboard', 403)
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (req.method !== 'GET') return no('GET only', 405)
  let name: string
  try { name = decodeURIComponent(m[1]!) } catch { return no('bad agent name', 400) }
  if (!BOT_RE.test(name)) {
    return no(name.includes('@') ? 'an agent on another computer: open its history on that computer' : 'bad agent name', 400)
  }
  const rawBefore = url.searchParams.get('before')
  const before = rawBefore ? decodeCursor(rawBefore) : null
  if (rawBefore && !before) return no('bad cursor', 400)
  const limit = Math.min(HISTORY_PAGE_MAX, Math.max(1, Math.floor(Number(url.searchParams.get('limit'))) || HISTORY_PAGE_DEFAULT))
  const q = normalizeQuery(url.searchParams.get('q'))
  try {
    const home = homeOf(o)
    const ref = await resolveBotRef(name, { ...knownBots(o), seeyouraiHome: home })
    if (!ref) return no(`unknown agent '${name}'`, 404)
    const raw = await readFile(botEnvPath(o.botsDir ?? botsDirOf(home), ref.name), 'utf8')
      .then(t => parseEnvFile(t), () => null) // a folder agent has no .env
    const sources: HistorySourceSpec[] = await webThreadSources(threadsDir(home, ref.name), HIDDEN_THREADS)
    const onClaude = !raw || harnessOf(raw).harness.kind === 'claude-code'
    if (onClaude) {
      const root = (raw ? declaredProjectsRoot(raw, home, ref.name) : undefined) ?? o.projectsRoot ?? projectsRoot()
      const folders = await transcriptFolders(root, { botDir: ref.dir, name: ref.name, id: raw?.[BOT_ID_KEY] ?? null, extra: raw?.TRANSCRIPT_DIRS ?? '' })
      sources.push(...await transcriptSources(root, folders))
    } else {
      // Antigravity, Grok Build, Codex: no Claude transcript; its Telegram messages are in our channel's own log.
      const tg = readTelegramLog(telegramStateDirOf(home, ref.name, raw ?? {}), { limit: 100_000 })
      sources.push(listSource('telegram-log', tg.map((c, n) => ({
        key: `tg ${c.key} ${n}`, ts: c.ts, source: 'telegram' as const, direction: c.direction, text: capText(c.text),
        ...(c.from ? { from: c.from } : {}), ...(c.to ? { to: c.to } : {}), ...(c.operator ? { operator: true as const } : {}),
      }))))
    }
    const page = await gatherHistoryFilled(sources, { before, limit, q })
    // Telegram lines name the person, never the chat's number; the operator's own chat is marked.
    const operatorChatId = resolveOperator(raw ?? {}, home).chatId
    const items = resolveTelegramPeople(page.items as unknown as ChannelItem[], operatorChatId) as unknown as HistoryItem[]
    return Response.json({
      bot: ref.name,
      items: items.map(({ chat: _c, ...rest }) => rest),
      cursor: page.cursor ? encodeCursor(page.cursor) : null,
      more: page.more,
      partial: page.partial,
    }, nostore)
  } catch (err) {
    return no(errorText(err), 500)
  }
}
