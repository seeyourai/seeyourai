// A bot as the page shows it: its picture, its `bot@host` name, the channels it can be
// reached on and the links it serves.

import { useBotLabel } from '../useBotLabel.ts'
import { useState, type CSSProperties } from 'react'
import { api, viewerUrl, type BotLink, type BotLinks, type ChannelHealth, type ChannelState, type FleetBot } from '../api.ts'
import { hostMap, qualify } from '../bot-identity.ts'
import { BotPicture } from './BotPicture.tsx'
import { usePoll } from '../hooks.ts'
import { Empty, Section } from './basics.tsx'
import { Badge } from './ui/badge.tsx'

// Coloured by OBSERVED state: red means declared and NOT running, on a bot that is (red is for
// what needs you). `unknown` (the process table could not be read) has its own colour. A stopped
// bot's channels are all down because the bot is, so they are grey, with no mark.
const HEALTH_CLASS: Record<ChannelHealth, 'ok' | 'destructive' | 'warn'> = {
  connected: 'ok',
  'not-connected': 'destructive',
  unknown: 'warn',
}
const HEALTH_MARK: Record<ChannelHealth, string> = { connected: '✓', 'not-connected': '✗', unknown: '?' }

// How messages reach the bot, when that is not the usual push over channels: typed into its
// session (channels off for the organization, or set so), or lost. Said in full.
function DeliveryChip({ delivery }: { delivery?: FleetBot['delivery'] }) {
  if (!delivery || (delivery.mode === 'channels' && !delivery.error)) return null
  return (
    <Badge variant={delivery.error ? 'destructive' : 'warn'} data-testid="delivery" title="seeyourai agent status shows the same">
      {delivery.text}
    </Badge>
  )
}

export function ChannelChips({ states, declared, delivery, running = true }: {
  states?: ChannelState[]
  declared: string[]
  delivery?: FleetBot['delivery']
  /** false: the bot is stopped. */
  running?: boolean
}) {
  // No observed data (remote host, or an older harness): show the declaration,
  // but never dressed up as health — no colour, and say which it is on hover.
  if (!states || states.length === 0) {
    if (declared.length === 0 && !delivery?.error && delivery?.mode !== 'typed') return null
    return (
      <div className="chips mt-2.5">
        <DeliveryChip delivery={delivery} />
        {declared.map(c => (
          <Badge key={c} variant="outline" title="declared in BOT_CMD — connection state not reported by this computer">
            {c.replace(/^plugin:/, '').split('@')[0]}
          </Badge>
        ))}
      </div>
    )
  }
  // `declared` also has flags that are no channel (`--chrome`, `--remote-control`) and have no
  // process to check. They stay visible, uncoloured.
  const observed = new Set(states.map(c => c.name))
  const extras = declared.filter(d => !observed.has(d))
  return (
    <div className="chips mt-2.5">
      {states.map(c => running ? (
        <Badge key={c.spec} variant={HEALTH_CLASS[c.health]} title={`${c.name}: ${c.detail}`}>
          {HEALTH_MARK[c.health]} {c.name}
        </Badge>
      ) : (
        <Badge key={c.spec} variant="outline" title={`${c.name}: off while the agent is stopped`}>{c.name}</Badge>
      ))}
      {extras.map(d => (
        <Badge key={d} variant="outline" title="capability flag — not a channel, so it has no connection state">
          {d}
        </Badge>
      ))}
      <DeliveryChip delivery={delivery} />
    </div>
  )
}

// Links (links.json): cards with previews, on the bot page.
// `ok === null` means NOT CHECKED and is neutral, never the colour of "down". A link's URL
// is always visible on hover.

function linkTone(link: BotLink): { cls: string; title: string } {
  if (link.ok === null) return { cls: '', title: `${link.url} — reachability not checked` }
  if (link.ok) return { cls: 'ok', title: `${link.url} — responded${link.status ? ` (HTTP ${link.status})` : ''} at ${link.probeUrl}` }
  return { cls: 'err', title: `${link.url} — no response at ${link.probeUrl}${link.detail ? `: ${link.detail}` : ''}` }
}

/** Full card: label, note, optional screenshot, optional live embed. */
export function LinkCard({ link }: { link: BotLink }) {
  const href = viewerUrl(link)
  const tone = linkTone(link)
  // A broken <img> collapses to a 2px sliver that reads as a rendering bug.
  // Say what happened instead — the bot pointed at an image that isn't there.
  const [shotFailed, setShotFailed] = useState(false)
  return (
    <div className="card link-card">
      <div className="row between gap-2.5">
        <a className="linkish" href={href} target="_blank" rel="noreferrer noopener" title={tone.title}>
          {link.label} ↗
        </a>
        <span className={`tag ${tone.cls}`} title={tone.title}>
          {link.ok === null ? 'not checked' : link.ok ? `up${link.status ? ` ${link.status}` : ''}` : 'no response'}
        </span>
      </div>
      <div className="mono-sm faint link-url" title={link.url}>{href}</div>
      {link.note && <div className="small muted mt-1.5">{link.note}</div>}
      {link.image && !shotFailed && (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {/* Referrer withheld: a bot's screenshot host has no business learning
              the dashboard's internal address. */}
          <img
            className="link-shot"
            src={link.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setShotFailed(true)}
          />
        </a>
      )}
      {link.image && shotFailed && (
        <div className="tiny faint link-note">image didn’t load — {decodeURIComponent(link.image.replace(/^.*[?&]path=/, ''))}</div>
      )}
      {link.embed && link.embedBlocked && (
        <div className="tiny faint link-note">
          preview unavailable — this site refuses to be embedded ({link.embedBlocked}). Open it in a tab instead.
        </div>
      )}
      {link.embed && !link.embedBlocked && (
        // allow-same-origin gives the frame ITS OWN origin. Without it every fetch the embedded
        // app makes to its own server is cross-origin and fails. It is only an escape when the
        // framed page is this dashboard.
        <iframe
          className="link-embed h-(--h)"
          src={link.embed}
          style={{ '--h': `${link.height ?? 320}px` } as CSSProperties}
          loading="lazy"
          title={link.label}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          referrerPolicy="no-referrer"
        />
      )}
    </div>
  )
}

/** Absent when a bot declared nothing. Problems with the file ARE shown. */
export function LinksSection({ data }: { data: BotLinks }) {
  if (!data.present && data.problems.length === 0) return null
  const groups = new Map<string, BotLink[]>()
  for (const l of data.links) {
    const key = l.group ?? ''
    const arr = groups.get(key)
    if (arr) arr.push(l)
    else groups.set(key, [l])
  }
  return (
    <Section title="Links" right={<span className="tiny faint mono-sm">{data.path.split('/').slice(-2).join('/')}</span>}>
      {data.problems.map(p => (
        <div key={p} className="err-box small mb-2.5">{p}</div>
      ))}
      {data.links.length === 0 && data.problems.length === 0 && (
        <Empty>This agent's links file declares nothing.</Empty>
      )}
      {[...groups].map(([name, links]) => (
        <div key={name}>
          {name && <div className="tiny faint mt-3 mb-1.5">{name}</div>}
          <div className="grid cols2">{links.map(l => <LinkCard key={l.url} link={l} />)}</div>
        </div>
      ))}
    </Section>
  )
}

// Bot name -> host, from tailnet peer discovery, polled slowly.
export function useHostMap(): { hostOf: (bot: string) => string | null; selfHost: string | null } {
  const peers = usePoll(() => api.peers(), 30_000)
  return hostMap(peers.data?.peers ?? [])
}

// A bot's mail identity, `bot@host`. `host` may be passed, else it is looked up.
export function BotName({ bot, host, picture }: { bot: string; host?: string | null; picture?: boolean }) {
  // Its display name when it has one; the tooltip keeps the ID (what is on disk and in its mail address).
  const label = useBotLabel(qualify(bot, host), bot)
  return (
    <span className="botname" title={qualify(bot, host)}>
      {picture && <BotPicture bot={bot} host={host} size="xs" className="self-center" />}
      <span className="botname-name">{label}</span>
      {host && !label.endsWith(`@${host}`) && <span className="botname-host">@{host}</span>}
    </span>
  )
}

/** What a bot that started before the last update says: it runs the old code until it restarts. */
export const OLD_VERSION_TEXT = 'Running an older version. Restart to update.'

/** The small "Update ready" tag on Home and on a bot's page; "waiting until idle…" once a restart is queued. */
export function UpdateReadyTag({ bot }: { bot: Pick<FleetBot, 'updateReady' | 'restartWhenIdle'> }) {
  if (bot.restartWhenIdle === 'restarting') return <span className="tag warn" data-testid="update-ready">restarting…</span>
  if (bot.restartWhenIdle === 'waiting') return <span className="tag warn" data-testid="update-ready" title={OLD_VERSION_TEXT}>waiting until idle…</span>
  if (!bot.updateReady) return null
  return <span className="tag warn" data-testid="update-ready" title={OLD_VERSION_TEXT}>Update ready</span>
}
