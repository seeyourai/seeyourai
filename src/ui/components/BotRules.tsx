// An agent's Rules tab: everything it may do, asks first, and never does, in one place, each item saying where it comes
// from (its permission setting, its access list, its instructions). The permission and access items are changed right
// here through the routes the settings pages already call; the instructions' are read-only, with a link to the
// editor. Owner only. Nothing is stored by this page (../rules.ts).

import { useCallback, useEffect, useState } from 'react'
import { api } from '../api.ts'
import { botTabHref } from '../../lib/core/bot-tabs.ts'
import { applyEdit, GROUPS, groupRules, SOURCE_LABEL, type Rule, type RuleInputs } from '../rules.ts'
import { Empty, ErrorBox, Loading } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { Section, SectionStack } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Card } from './ui/card.tsx'

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The page's content for rules already read. `onEdit` makes a change; `busy` is the rule being changed. */
export function RulesBody({ bot, inputs, onEdit, busy }: { bot: string; inputs: RuleInputs; onEdit?: (r: Rule) => void; busy?: string | null }) {
  const groups = groupRules(inputs)
  return (
    <SectionStack data-testid="bot-rules">
      <p className="m-0 text-sm text-muted-foreground">
        What {bot} may do, asks you first, and never does, from its permission setting, its access list and its instructions. Changes to the first two take effect when it next restarts.
      </p>
      {GROUPS.map(g => (
        <Section key={g.id} title={g.title} note={g.note} testid={`rules-${g.id}`}>
          {groups[g.id].length === 0 ? <Empty>Nothing listed.</Empty> : (
            <Card className="gap-0 divide-y divide-border p-0">
              {groups[g.id].map(r => (
                <div key={r.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5" data-testid="rule">
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="text-sm break-words">{r.text}</div>
                    {r.fixed && <div className="text-xs text-faint">{r.fixed}</div>}
                  </div>
                  <Badge variant="outline" data-testid="rule-source">{SOURCE_LABEL[r.source]}</Badge>
                  {r.edit && onEdit && (
                    <Button type="button" size="sm" variant="outline" disabled={busy != null} data-testid="rule-edit" onClick={() => onEdit(r)}>
                      {busy === r.id ? 'Saving…' : r.editLabel}
                    </Button>
                  )}
                  {r.source === 'instructions' && (
                    <Link to={botTabHref(bot, 'about')} className="linkish text-xs" >Edit in instructions</Link>
                  )}
                </div>
              ))}
            </Card>
          )}
        </Section>
      ))}
    </SectionStack>
  )
}

export function BotRules({ bot }: { bot: string }) {
  const [inputs, setInputs] = useState<RuleInputs | null>(null)
  const [owner, setOwner] = useState<boolean | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const about = await api.botAbout(bot)
      setOwner(about.canEdit)
      if (!about.canEdit) return
      // Each part is read apart: one that cannot be read leaves the others.
      const [permission, telegram] = await Promise.all([api.permissionMode(bot).catch(() => null), api.telegram(bot).catch(() => null)])
      setInputs({
        permission,
        telegram,
        instructions: about.instructions.content,
      })
      setErr(null)
    } catch (e) { setErr(msg(e)) }
  }, [bot])
  useEffect(() => { void load() }, [load])

  const onEdit = async (r: Rule) => {
    if (!r.edit) return
    if (r.confirm && !window.confirm(r.confirm)) return
    setBusy(r.id); setErr(null)
    try { await applyEdit(api, bot, r.edit); await load() } catch (e) { setErr(msg(e)) } finally { setBusy(null) }
  }

  if (err && !inputs) return <ErrorBox error={err} />
  if (owner === false) return <Empty>Only the owner can see and change an agent&apos;s rules.</Empty>
  if (!inputs) return <Loading what="rules" />
  return (
    <>
      {err && <ErrorBox error={err} />}
      <RulesBody bot={bot} inputs={inputs} onEdit={r => void onEdit(r)} busy={busy} />
    </>
  )
}
