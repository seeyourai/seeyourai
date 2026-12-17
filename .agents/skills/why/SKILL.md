---
name: why
description: Answer, then list where each part came from. Use for /why <question>, or when asked how you know something.
---

# /why: answer, then show your sources

The owner asked `/why <question>`. Answer it plainly, then end the reply with a **Sources** block. The dashboard
reads that block, checks each source against your folder, and shows it as chips the owner can open, fix or flag.
A source you invented shows as "not found", so name only what is real.

## Steps

1. Answer the question in a few sentences, from what you have loaded or read this session.
2. Work out, for each claim, where it came from: a memory note, a skill, a line of your instructions, an earlier
   chat message, or your own reasoning.
3. If you are unsure which note held a fact, read the note (or search `memory/`) before you name it.
4. End the reply with the block below, and put nothing after it.

## The block (exactly this format)

```
Sources:
- memory: memory/<file>.md
- skill: <skill-name>
- instruction: CLAUDE.md ('<short quote of the line>')
- chat: <date> '<short quote>'
- guess: (no source; my own reasoning)
```

- One source per line, each starting with `- ` and one of `memory`, `skill`, `instruction`, `chat`, `guess`.
- `memory:` is the path under your folder, for example `memory/web-analytics-access.md`.
- `instruction:` is `CLAUDE.md` or `AGENTS.md`, with a short quote copied from the line (the quote is checked).
- `chat:` is the date (`2026-12-01`) and a short quote of what was said.
- Every claim in the answer needs at least one source line, or `guess`.

## Rules

- **Never invent a file name.** Name only files you actually read or that are loaded in this session.
- If you read nothing and are reasoning from general knowledge, say so: `- guess: (no source; my own reasoning)`.
  Saying "guess" is honest and good. A made-up source is the one thing to avoid.
- Do not paste secrets, tokens or private data into a quote.
- The block is the last thing in the reply. No text, signature or question after it.
