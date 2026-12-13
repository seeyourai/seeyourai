// A bot's Package tab: exactly what this agent would take to a worker (the real packer's output, the same as
// `seeyourai job package`), grouped in plain words: who it is, what it can do, what it remembers, the task, the tools it
// connects to, and what stays home. Every item opens to its file text. Owner only. Nothing here is built in the page:
// the server sends the finished view, and the words around it come from ../package-plain.ts.

import { useState, type ReactNode } from 'react'
import { api, bytes } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { isMarkdownPath, modeFor, readMode, splitFrontMatter, writeMode, type FileViewMode } from '../file-view-mode.ts'
import { sessionStore } from '../open-state.ts'
import { count, instructionsLine, plainLeftOut, plainSkillNote, plainWarning } from '../package-plain.ts'
import type { PackageView } from '../../lib/jobs/package-view-types.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Section, SectionStack } from './Section.tsx'
import { Badge } from './ui/badge.tsx'
import { Markdown } from './Markdown.tsx'
import { Card } from './ui/card.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
import { Switch } from './ui/switch.tsx'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx'

type PackageFileView = PackageView['files'][number]

/** One item: a plain label, an optional line under it, its size, and (when the text is known) a click to open the file. */
function ItemRow({ label, line, file, mono }: { label: ReactNode; line?: string; file?: PackageFileView; mono?: boolean }) {
  const [open, setOpen] = useState(false)
  const head = (
    <>
      {file?.content !== undefined && <span aria-hidden className="mt-0.5 flex-none">{open ? '▾' : '▸'}</span>}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={mono ? 'font-mono text-[12.5px] break-all' : 'text-sm font-medium break-words'}>{label}</span>
        {line && <span className="text-xs break-words text-muted-foreground">{line}</span>}
      </span>
      {file && <span className="ml-auto flex-none text-[11px] text-faint">{bytes(file.bytes)}</span>}
    </>
  )
  // A recorded job manifest keeps names and sizes, never text: its rows are plain.
  if (!file || file.content === undefined) {
    return <div className="flex min-h-11 w-full items-start gap-2.5 px-2 py-2 text-foreground" data-testid="package-file">{head}</div>
  }
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-testid="package-file">
      <CollapsibleTrigger className="flex min-h-11 w-full cursor-pointer items-start gap-2.5 rounded-md border-0 bg-transparent px-2 py-2 text-left text-foreground hover:bg-muted">
        {head}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FileText path={file.path} content={file.content} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/** An opened file's text. A Markdown file has a Rendered | Raw switch (Rendered first; the choice is kept for the session and shared by every file); anything else is the raw text. */
function FileText({ path, content }: { path: string; content: string }) {
  // Mounted each time the item opens, so it picks up a choice made on another file.
  const [mode, setMode] = useState<FileViewMode>(() => modeFor(path, readMode(sessionStore())))
  const raw = <pre className="m-0 mt-1 mb-1 max-h-[480px] overflow-auto rounded-lg border border-border bg-muted/30 p-3 font-mono text-[12.5px] break-words whitespace-pre-wrap text-foreground/85" data-testid="package-file-text">{content}</pre>
  if (!isMarkdownPath(path)) return raw
  const { front, body } = splitFrontMatter(content)
  return (
    <div className="mt-1 mb-1 flex flex-col gap-2">
      <Tabs value={mode} onValueChange={v => { const m: FileViewMode = v === 'raw' ? 'raw' : 'rendered'; setMode(m); writeMode(sessionStore(), m) }}>
        <TabsList aria-label="How to show this file">
          <TabsTrigger value="rendered">Rendered</TabsTrigger>
          <TabsTrigger value="raw">Raw</TabsTrigger>
        </TabsList>
      </Tabs>
      {mode === 'raw' ? raw : (
        <div className="max-h-[480px] overflow-auto rounded-lg border border-border bg-muted/30 p-3" data-testid="package-file-rendered">
          {front !== null && front.trim() !== '' && (
            <pre className="m-0 mb-3 border-b border-border pb-2 font-mono text-[11.5px] break-words whitespace-pre-wrap text-muted-foreground" data-testid="package-file-front">{front}</pre>
          )}
          <Markdown text={body} httpsOnly remoteImages="off" />
        </div>
      )}
    </div>
  )
}

const NOTICE = 'rounded-lg border border-warn/50 bg-warn/8 p-3 text-[13px] text-foreground'
const HINT = 'text-xs text-muted-foreground'

export function BotPackage({ bot }: { bot: string }) {
  const [shared, setShared] = useState(false)
  const pkg = usePoll(() => api.agentPackage(bot, shared), 0, [bot, shared])
  if (pkg.error) return <ErrorBox error={pkg.error} />
  if (!pkg.data) return <Loading what="Packing" />
  return <PackageBody v={pkg.data} title={`What ${bot} would take to a worker`} shared={{ on: shared, set: setShared }} />
}

/**
 * The package as a page. The Package tab feeds it the live build (items open to their text); a job's run detail feeds it
 * the recorded manifest (the same groups, names and sizes only).
 */
export function PackageBody({ v, title, shared }: { v: PackageView; title: string; shared?: { on: boolean; set: (b: boolean) => void } }) {
  const of = (part: PackageFileView['part']) => v.files.filter(f => f.part === part)
  const byPath = (p: string) => v.files.find(f => f.path === p)
  const skillMd = (name: string) => byPath(`skills/${name}/SKILL.md`)
  const instructions = of('instructions')
  const worker = of('worker')
  const notes = v.memoryNotes ?? []
  const index = of('memory').filter(f => f.path === 'memory/MEMORY.md' || f.path === 'memory/shared-MEMORY.md')
  const card = of('card')
  const mcp = of('mcp')
  const manifest = of('manifest')
  const sum = (fs: PackageFileView[]) => fs.reduce((n, f) => n + f.bytes, 0)
  const skillBytes = sum(of('skills'))
  const noteBytes = sum(of('memory'))
  const attention = v.leftOut.length + v.skills.reduce((n, s) => n + s.notes.length, 0)
  // Warnings that are not about one skill (a note cut, a shared index trimmed, an MCP list skipped).
  const general = v.warnings.filter(w => !/^skills?\W/.test(w) && !/^skill '/.test(w))
  const noteFor = (path: string) => notes.find(n => n.path === path)

  return (
    <SectionStack data-testid="bot-package">
      <Card size="sm" className="gap-1 px-4 py-3.5" data-testid="package-total">
        <div className="text-sm font-medium">{title}</div>
        <div className="font-mono text-2xl font-semibold tracking-tight">{v.package.files} files · {bytes(v.package.bytes)}</div>
        <div className={HINT}>A worker gets this small bundle instead of the whole agent: {count(v.skills.length, 'skill')}, {count(of('memory').filter(f => !index.includes(f)).length, 'memory note')}{card.length ? (card.length > 1 ? ', the task cards' : ', the task card') : ''} and {count(v.mcpServers.length, 'tool connection')}.</div>
        <div className="font-mono text-[11px] break-all text-faint" title={v.package.sha256}>{v.package.sha256 && `sha256 ${v.package.sha256}`}</div>
        {v.package.manifest?.omitted && <div className="text-xs text-warn" data-testid="package-omitted">Cut to stay small: {Object.entries(v.package.manifest.omitted).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(', ')} not listed.</div>}
      </Card>

      {(attention > 0 || general.length > 0) && (
        <Section title="Worth a look" note={`${attention + general.length}`} testid="package-warnings">
          <div className="flex flex-col gap-2">
            {v.leftOut.map(l => (
              <div key={l.name} className={NOTICE} data-testid="package-warning"><Badge variant="attention">left out</Badge> The <b>{l.name}</b> skill did not go in: {plainLeftOut(l.why)}</div>
            ))}
            {v.skills.flatMap(s => s.notes.map((n, i) => (
              <div key={`${s.name}-${i}`} className={NOTICE} data-testid="package-warning"><Badge variant="warn">cleaned</Badge> {plainSkillNote(n)}</div>
            )))}
            {general.map((w, i) => <div key={i} className={NOTICE} data-testid="package-warning">{plainWarning(w)}</div>)}
          </div>
        </Section>
      )}

      <Section title="Who it is" note={instructions.length ? bytes(sum(instructions)) : undefined} testid="package-who">
        {instructions.length === 0 ? <div className={HINT}>No instructions file goes with it.</div> : (
          <Card className="gap-0 p-2">
            {instructions.map(f => <ItemRow key={f.path} label={f.path} mono line={instructionsLine(f.path, f.content) || 'Its instructions: who the agent is and how it works.'} file={f} />)}
          </Card>
        )}
      </Section>

      {worker.length > 0 && (
        <Section title="Standing worker instructions" note={bytes(sum(worker))} testid="package-worker">
          <Card className="gap-0 p-2">
            {worker.map(f => <ItemRow key={f.path} label={f.path} mono line="Extra instructions from the agent's jobs/WORKER.md, added to every job it sends." file={f} />)}
          </Card>
        </Section>
      )}

      <Section title="What it can do" note={`${count(v.skills.length, 'skill')} · ${bytes(skillBytes)}`} testid="package-skills">
        {v.skills.length === 0 && v.leftOut.length === 0 && <div className={HINT}>No skills of its own go with it.</div>}
        {v.skills.length > 0 && (
          <Card className="gap-0 p-2">
            {v.skills.map(s => {
              const md = skillMd(s.name)
              return (
                <div key={s.name} data-testid="package-skill">
                  <ItemRow label={<>{s.name}{s.notes.length > 0 && <> <Badge variant="warn">{s.notes.length} cleaned</Badge></>}</>} line={s.front.description || (md?.content !== undefined ? 'No description.' : undefined)} file={md ? { ...md, bytes: sum(of('skills').filter(f => f.path.split('/')[1] === s.name)) } : undefined} />
                </div>
              )
            })}
          </Card>
        )}
        {v.leftOut.map(l => (
          <Card key={l.name} size="sm" className="gap-1.5 border-warn/50 px-3.5" data-testid="package-left-out">
            <div className="flex items-center gap-2"><b>{l.name}</b><Badge variant="attention">left out</Badge></div>
            <div className={HINT}>{plainLeftOut(l.why)}</div>
          </Card>
        ))}
      </Section>

      <Section title="What it remembers" note={`${count(notes.length || of('memory').length - index.length, 'note')} · ${bytes(noteBytes)}`} testid="package-memory" action={!shared ? undefined :
        <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground">
          Shared index <Switch checked={shared.on} onCheckedChange={shared.set} aria-label="Include the shared memory index" data-testid="package-shared-index" />
        </label>
      }>
        <div className={HINT}>Not all of its memory goes. By default it is the notes its MEMORY.md links, plus any note marked <code>package: always</code> and any note a card links. A job can leave memory out with <code>--memory none</code> or name its own notes with <code>--memory</code>.</div>
        {of('memory').length === 0 ? <div className={HINT}>No notes go with this one.</div> : (
          <Card className="gap-0 p-2">
            {of('memory').filter(f => !index.includes(f)).map(f => {
              const n = noteFor(f.path)
              return <ItemRow key={f.path} label={n?.name || f.path} line={n ? n.description || f.path : undefined} file={f} />
            })}
            {index.map(f => <ItemRow key={f.path} label={f.path.replace(/^memory\//, '')} line={f.path.includes('shared') ? 'The index of the shared notes: one line each.' : 'The index of the notes above, so the worker knows what is there.'} file={f} />)}
          </Card>
        )}
      </Section>

      {card.length > 0 && (
        <Section title="The task" testid="package-task">
          <Card className="gap-0 p-2">{card.map(f => <ItemRow key={f.path} label={f.path.startsWith('cards/') ? `Card ${f.path.slice(6, -3)}` : 'The card for this job'} line={f.path.startsWith('cards/') ? 'Named in the task: its description and notes, since a worker cannot read the board.' : 'What it is being asked to do.'} file={f} />)}</Card>
        </Section>
      )}

      <Section title="Tools it connects to" note={count(v.mcpServers.length, 'server')} testid="package-tools">
        {v.mcpServers.length === 0 ? <div className={HINT}>None listed.</div> : (
          <>
            <div className="flex flex-wrap gap-1.5">{v.mcpServers.map(m => <Badge key={m} variant="outline" className="font-mono">{m}</Badge>)}</div>
            <div className={HINT}>Only the names go, so a worker knows what the agent has. Passwords and keys are removed, and none of these is connected for the worker.</div>
            {mcp.length > 0 && <Card className="gap-0 p-2">{mcp.map(f => <ItemRow key={f.path} label="mcp.json" line="The server list with every secret removed." file={f} />)}</Card>}
          </>
        )}
      </Section>

      <Section title="Not included" testid="package-not-included">
        <Card size="sm" className="gap-1.5 px-4">
          <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-[13px] text-foreground">
            <li><b>Schedules.</b> A worker never runs the agent's timers.</li>
            <li><b>Passwords and keys.</b> The .env file and any token stay home.</li>
            <li><b>Live tool connections.</b> The worker sees the names above, not a running connection.</li>
            <li><b>Any memory not listed above.</b> The worker can ask the agent for a note it needs.</li>
          </ul>
        </Card>
      </Section>

      {manifest.length > 0 && <Section title="Also in the package"><Card className="gap-0 p-2">{manifest.map(f => <ItemRow key={f.path} label="manifest.json" line="The list of everything in the bundle, with sizes." file={f} />)}</Card></Section>}
    </SectionStack>
  )
}
