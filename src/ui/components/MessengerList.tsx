// The messenger's list of agents (a person with more than one): picture, name, the last message, an unread dot.
// Nothing here reads anything but what MessengerView hands it (the person's own threads).

import { Link } from './bot-parts.tsx'
import { BotPicture } from './BotPicture.tsx'
import { chatHref, isUnread, previewLine, type MemberAgent } from '../messenger.ts'
import { pictureImageUrl } from '../picture-image.ts'

/** The newest line of a person's thread with one agent. */
export interface Tail { text: string; direction: 'in' | 'out'; ts: string }

/** An agent's picture as the messenger draws it: the uploaded still from the one picture route a member may read, else letters. */
export function MemberPicture({ agent, size = 'md' }: { agent: MemberAgent; size?: 'sm' | 'md' }) {
  return <BotPicture bot={agent.name} size={size} picture={agent.picture ? 'image' : null} emoji={null} still={null} {...(agent.picture ? { imageSrc: pictureImageUrl(agent.name) } : {})} />
}

export function MessengerList({ agents, tails, seen }: { agents: readonly MemberAgent[]; tails: Readonly<Record<string, Tail | undefined>>; seen: Readonly<Record<string, string>> }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0" data-testid="messenger-list">
      {agents.map(a => {
        const tail = tails[a.name]
        const unread = isUnread(tail, seen[a.name])
        return (
          <li key={a.name} className="border-b border-border">
            <Link to={chatHref(a.name)} className="flex min-h-16 items-center gap-3 px-4 py-2 text-foreground no-underline" data-testid="messenger-row" data-agent={a.name}>
              <MemberPicture agent={a} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={`truncate text-base ${unread ? 'font-semibold' : 'font-medium'}`}>{a.displayName}</span>
                <span className="truncate text-sm text-muted-foreground">{previewLine(tail?.text, tail?.direction)}</span>
              </span>
              {unread && <span className="size-2.5 flex-none rounded-full bg-primary" role="img" aria-label="New message" data-testid="messenger-unread" />}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
