// A bot's Package tab: exactly what this agent would take to a worker (the real packer's output, the same as
// `seeyourai job package`): its instructions, live skills with their cleaned front matter and what cleaning
// took out, memory notes, the shared index when opted in, the MCP list as redacted, and the total size and hash.
// Owner only; every file opens read-only. Nothing here is built in the page: the server sends the finished view.

import { useState } from 'react'
import { api, bytes } from '../api.ts'
import { usePoll } from '../hooks.ts'
import type { PackageView } from '../../lib/jobs/package-view-types.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Section, SectionStack } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Card } from './ui/card.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
import { Switch } from './ui/switch.tsx'

type PackageFileView = PackageView['files'][number]

function FileRow({ f }: { f: PackageFileView }) {
  const [open, setOpen] = useState(false)
  // A recorded job manifest keeps names and sizes, never text: its rows are plain.
  if (f.content === undefined) {
    return (
      <div className="flex min-h-11 w-full items-center gap-2.5 px-2 py-1.5 font-mono text-[12.5px] text-foreground" data-testid="package-file">
        <span className="min-w-0 break-all">{f.path}</span>
        <span className="ml-auto flex-none text-[11px] text-faint">{bytes(f.bytes)}</span>
      </div>
    )
  }
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-testid="package-file">
      <CollapsibleTrigger className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-left font-mono text-[12.5px] text-foreground hover:bg-muted">
        <span aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="min-w-0 break-all">{f.path}</span>
        <span className="ml-auto flex-none text-[11px] text-faint">{bytes(f.bytes)}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="m-0 mt-1 max-h-[480px] overflow-auto rounded-lg border border-border bg-muted/30 p-3 font-mono text-[12.5px] break-words whitespace-pre-wrap text-foreground/85" data-testid="package-file-text">{f.content ?? ''}</pre>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Files({ files }: { files: PackageFileView[] }) {
  return <Card className="gap-0 p-2">{files.map(f => <FileRow key={f.path} f={f} />)}</Card>
}

const NOTICE = 'rounded-lg border border-warn/50 bg-warn/8 p-3 text-[13px] text-foreground'

export function BotPackage({ bot }: { bot: string }) {
  const [shared, setShared] = useState(false)
  const pkg = usePoll(() => api.agentPackage(bot, shared), 0, [bot, shared])
  if (pkg.error) return <ErrorBox error={pkg.error} />
  if (!pkg.data) return <Loading what="Packing" />
  return <PackageBody v={pkg.data} title={`What ${bot} would take to a worker`} shared={{ on: shared, set: setShared }} />
}

/**
 * The package as a page: the total, warnings, instructions, skills, memory and MCP servers. The Package tab feeds it the
 * live build (files open to their text); a job's run detail feeds it the recorded manifest (the same rows, no text).
 */
export function PackageBody({ v, title, shared }: { v: PackageView; title: string; shared?: { on: boolean; set: (b: boolean) => void } }) {
  const of = (part: PackageFileView['part']) => v.files.filter(f => f.part === part)
  const skillFiles = (name: string) => v.files.filter(f => f.part === 'skills' && f.path.split('/')[1] === name)
  const other = v.files.filter(f => f.part === 'manifest' || f.part === 'card')
  const attention = v.leftOut.length + v.skills.reduce((n, s) => n + s.notes.length, 0)
  // Warnings that are not about one skill (a note cut, a shared index trimmed, an MCP list skipped).
  const general = v.warnings.filter(w => !/^skills?\W/.test(w) && !/^skill '/.test(w))

  return (
    <SectionStack data-testid="bot-package">
      <Card size="sm" className="gap-1 px-4 py-3.5" data-testid="package-total">
        <div className="text-sm font-medium">{title}</div>
        <div className="font-mono text-2xl font-semibold tracking-tight">{v.package.files} files · {bytes(v.package.bytes)}</div>
        <div className="font-mono text-[11px] break-all text-faint" title={v.package.sha256}>sha256 {v.package.sha256}</div>
        {v.package.manifest?.omitted && <div className="text-xs text-warn" data-testid="package-omitted">Cut to stay small: {Object.entries(v.package.manifest.omitted).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ')} not listed.</div>}
      </Card>

      {(attention > 0 || general.length > 0) && (
        <Section title="Warnings" note={`${attention + general.length}`} testid="package-warnings">
          <div className="flex flex-col gap-2">
            {v.leftOut.map(l => (
              <div key={l.name} className={NOTICE} data-testid="package-warning"><Badge variant="attention">left out</Badge> <b>{l.name}</b>: {l.why}</div>
            ))}
            {v.skills.flatMap(s => s.notes.map((n, i) => (
              <div key={`${s.name}-${i}`} className={NOTICE} data-testid="package-warning"><Badge variant="warn">cleaned</Badge> {n}</div>
            )))}
            {general.map((w, i) => <div key={i} className={NOTICE} data-testid="package-warning">{w}</div>)}
          </div>
        </Section>
      )}

      <Section title="Instructions" note={`${of('instructions').length}`}><Files files={of('instructions')} /></Section>

      <Section title="Skills" note={`${v.skills.length}`}>
        {v.skills.length === 0 && v.leftOut.length === 0 && <div className="text-xs text-muted-foreground">No skills of its own go with it.</div>}
        <div className="flex flex-col gap-3">
          {v.skills.map(s => (
            <Card key={s.name} size="sm" className="gap-2 px-3.5" data-testid="package-skill">
              <div className="flex flex-wrap items-center gap-2">
                <b>{s.name}</b>
                {s.notes.length > 0 && <Badge variant="warn">{s.notes.length} cleaned</Badge>}
              </div>
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                {Object.entries(s.front).map(([k, val]) => (
                  <div key={k} className="contents"><dt className="font-mono text-faint">{k}</dt><dd className="m-0 break-words">{val}</dd></div>
                ))}
              </dl>
              <Files files={skillFiles(s.name)} />
            </Card>
          ))}
          {v.leftOut.map(l => (
            <Card key={l.name} size="sm" className="gap-1.5 border-warn/50 px-3.5" data-testid="package-left-out">
              <div className="flex items-center gap-2"><b>{l.name}</b><Badge variant="attention">left out</Badge></div>
              <div className="text-xs text-muted-foreground">{l.why}</div>
            </Card>
          ))}
        </div>
      </Section>

      <Section title="Memory" note={`${of('memory').length}`} action={!shared ? undefined :
        <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground">
          Shared index <Switch checked={shared.on} onCheckedChange={shared.set} aria-label="Include the shared memory index" data-testid="package-shared-index" />
        </label>
      }>
        {of('memory').length === 0 ? <div className="text-xs text-muted-foreground">No notes go with it. The notes memory/MEMORY.md links go by default (unless the job says memory none), and so does any note that says package: always or that a card links.</div> : <Files files={of('memory')} />}
      </Section>

      <Section title="MCP servers" note="names only; secrets removed">
        {v.mcpServers.length === 0 ? <div className="text-xs text-muted-foreground">None listed.</div> : (
          <>
            <div className="flex flex-wrap gap-1.5">{v.mcpServers.map(m => <Badge key={m} variant="outline" className="font-mono">{m}</Badge>)}</div>
            <Files files={of('mcp')} />
          </>
        )}
      </Section>

      {other.length > 0 && <Section title="Also in the package"><Files files={other} /></Section>}
    </SectionStack>
  )
}
