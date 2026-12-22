// Two pages that used to be panels on Computers, and are not about a computer: About you (what every agent knows
// about its owner) and Agent settings (what holds for every agent: defaults, how messages reach them, the brain
// folder, and the mail they send each other). The panels are the ones that were on Computers, moved as they were.

import { useState } from 'react'
import { api, relative } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Item, ItemContent, ItemGroup } from '@/components/ui/item'
import { Section, SectionStack } from '../components/Section.tsx'
import { Empty, Panel } from '../components/basics.tsx'
import { BotName, useHostMap } from '../components/bot-badges.tsx'
import { AboutYouPanel } from '../components/AboutYouPanel.tsx'
import { BrainFolderPanel } from '../components/BrainFolderPanel.tsx'
import { ChannelsCheck } from '../components/ChannelsCheck.tsx'
import { FromPrimaryRow, HostSwitchRow } from '../components/HostSwitchRow.tsx'
import { InstallDefaults } from '../components/InstallDefaults.tsx'

export function AboutYouView() {
  return (
    <SectionStack>
      <h1 className="page m-0">About you</h1>
      <AboutYouPanel />
    </SectionStack>
  )
}

// A mail from/to may ALREADY be qualified (bot@host, stamped on a cross-host
// send) or a bare local name. Render both as bot@host: split an existing
// qualifier, else resolve the host from discovery.
function MailParty({ name, hostOf }: { name: string; hostOf: (b: string) => string | null }) {
  const at = name.indexOf('@')
  // The harness sets this: it could not tell which machine the message came from.
  if (name.endsWith('@unverified')) return <><span>{name.slice(0, at)}</span><Badge variant="warn" title="Came from a machine this computer does not recognise. The name is only a claim.">unverified sender</Badge></>
  if (at > 0) return <BotName bot={name.slice(0, at)} host={name.slice(at + 1)} picture />
  return <BotName bot={name} host={hostOf(name)} picture />
}

const stateTone = (s: string): 'ok' | 'destructive' | 'warn' =>
  s === 'processed' ? 'ok' : s === 'dropped' || s === 'failed' ? 'destructive' : 'warn'

// The message bodies are shown as TEXT and never as markup: this is content written by autonomous agents,
// which is exactly the sort of thing that should not be able to inject anything into the page that watches them.
// React escaping does that by default here, and that default is the point.
function AgentMail() {
  const mail = usePoll(api.mail, 20_000)
  const { hostOf } = useHostMap()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Section title="Agent-to-agent mail">
      <Panel state={mail} what="Reading the mail log">
        {m => m.messages.length === 0 ? (
          <Empty>No mail traffic recorded.</Empty>
        ) : (
          <Card className="gap-0 py-0">
            <ItemGroup role={undefined} className="gap-0 divide-y divide-border">
              {[...m.messages].reverse().slice(0, 60).map(msg => {
                const isOpen = open === msg.id
                return (
                  <Item key={msg.id} size="sm" className="cursor-pointer flex-nowrap items-start rounded-none" onClick={() => setOpen(isOpen ? null : msg.id)}>
                    <span className="w-[84px] flex-none tabular-nums text-xs text-faint" title={new Date(msg.ts).toLocaleString()}>{relative(msg.ts)}</span>
                    <ItemContent className="min-w-0 gap-0">
                      <div className="row small gap-[7px] flex-wrap">
                        <MailParty name={msg.from} hostOf={hostOf} />
                        <span className="faint">→</span>
                        <MailParty name={msg.to} hostOf={hostOf} />
                        {msg.hops > 1 && <Badge variant="outline">{msg.hops} hops</Badge>}
                        <Badge variant={stateTone(msg.state)}>{msg.state}</Badge>
                      </div>
                      {msg.subject && <div className="small mt-1">{msg.subject}</div>}
                      <div className={`small muted mt-1 ${isOpen ? 'whitespace-pre-wrap [word-break:break-word]' : 'overflow-hidden text-ellipsis whitespace-nowrap'}`}>
                        {msg.text}
                      </div>
                    </ItemContent>
                  </Item>
                )
              })}
            </ItemGroup>
          </Card>
        )}
      </Panel>
    </Section>
  )
}

export function AgentSettingsView() {
  return (
    <SectionStack>
      <h1 className="page m-0">Agent settings</h1>
      <BrainFolderPanel />
      <Section title="Defaults for every agent"><InstallDefaults /></Section>
      <Section title="Steward"><div className="flex flex-col gap-2"><HostSwitchRow /><FromPrimaryRow /></div></Section>
      <Section title="Agent messages"><ChannelsCheck /></Section>
      <AgentMail />
    </SectionStack>
  )
}
