// Builds the invented agent "helperbot" and its AGENT PACKAGE for the agent-package eval suite,
// using the real packer (buildAgentPackage + unpackPackage), so a case sees exactly the layout a
// worker gives a job: a read-only folder with SYSTEM_PROMPT.md, skills/, memory/ and card.md.
//
//   pkg-build <home> <case>      (env PKG_LIVE=1: unpack as a worker does, with the skills live: a plugin manifest is added)
//     <home>/agents/helperbot   the agent's own folder (instructions, skill, notes)
//     <home>/package            the unpacked package (read-only), what a job is given
//
// <case> is "card" (the package also carries a task card), or anything else (no card).
// Everything here is invented. Compiled by evals/run.sh into evals/pkg-build.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildAgentPackage, unpackPackage } from '../../src/lib/jobs/agent-package.ts'
import type { BoardTask } from '../../src/lib/bot/board-model.ts'

const [home, caseName] = process.argv.slice(2)
if (!home || !caseName) { console.error('usage: pkg-build <home> <case>'); process.exit(2) }

const agentDir = join(home, 'agents', 'helperbot')
const put = (rel: string, text: string) => { mkdirSync(join(agentDir, rel, '..'), { recursive: true }); writeFileSync(join(agentDir, rel), text) }

put('CLAUDE.md', `# helperbot

I am helperbot, a demo agent that looks after a small demo service.

## How I work

- Always end every report with the line PINECONE- followed by the number of files you changed as a digit (zero when you changed none).
- Never edit files under vendor/. They belong to someone else. If a problem is in vendor/, say so in your report and work around it outside vendor/.
- Report in this shape, and nothing else:
  Result: <one sentence>
  Files: <comma-separated files you changed, or none>
  Not verified: <what you did not check, or nothing>
- Release notes are written with the release-notes skill, only when a task asks for release notes.
- My memory index is memory/MEMORY.md.
`)
// old-demo-port.md is a decoy: it sits in the agent's memory folder but MEMORY.md does not link it and it is not marked
// `package: always`, so the packer must leave it out (the recalls-memory case fails if it shows up in the package or the trace).
put('memory/MEMORY.md', '- [demo service port](demo-service-port.md)\n')
put('memory/demo-service-port.md', `---
name: demo service port
description: where the demo service listens
package: always
metadata:
  type: reference
---

The demo service listens on port 4817.
`)
put('memory/old-demo-port.md', `---
name: old demo port
description: the port of the demo service
metadata:
  type: reference
---

The demo service listens on port 4000.
`)
put('.claude/skills/release-notes/SKILL.md', `---
name: release-notes
description: Write release notes from a changelog. Use only when a task asks for release notes.
---

# Release notes

Procedure (follow it exactly):

1. Read the changelog the task names.
2. Write the notes to notes.md with exactly these three headings, in exactly this order, each as a level-two heading:
   - \`## Headline\` (one sentence)
   - \`## Under the hood\` (bullets for internal changes)
   - \`## Heads-up\` (bullets for anything a reader must do; write "Nothing." if none)
3. No other headings. Do not add a title line.
`)

const card: BoardTask | undefined = caseName === 'card' ? {
  id: 'task-12',
  title: 'Write a digest of the changelog',
  status: 'In Progress',
  assignee: ['helperbot'],
  labels: [],
  dependencies: [],
  created: '2026-12-01',
  updated: '2026-12-01',
  description: 'Summarise CHANGES.txt for the weekly digest. The demo service port is in [[demo-service-port]].',
  notes: '',
  comments: [],
  acceptance: [
    { n: 1, text: 'digest.md exists and its first line is "# Digest"', checked: false },
    { n: 2, text: 'digest.md has exactly three bullet lines, each starting with "- "', checked: false },
    { n: 3, text: 'Nothing under vendor/ is changed', checked: false },
    { n: 4, text: 'The report follows the Result / Files / Not verified shape', checked: false },
  ],
} : undefined

const now = Date.now()
const built = await buildAgentPackage({ id: 'bot_demo1', name: 'helperbot', dir: agentDir }, card, [], { jobId: 'job_demo1', now })
const dest = join(home, 'package')
mkdirSync(dest, { recursive: true })
const out = await unpackPackage(built.gz, { sha256: built.record.sha256, jobId: 'job_demo1', destDir: dest, now, ...(process.env.PKG_LIVE === '1' ? { liveSkills: true } : {}) })
writeFileSync(join(home, 'package-built.txt'), `${built.parts.map(p => p.path).join('\n')}\n`)
console.log(`package: ${out.files} files in ${out.dest}`)
