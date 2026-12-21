import { describe, expect, test } from 'bun:test'
import { isNotePrivate, MARKED_PRIVATE, notePrivacy, UNCLOSED_FRONTMATTER } from '../src/brain/note-rules.ts'
import { frontmatter } from '../src/lib/core/frontmatter.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const fm = (lines: string, body = 'Body.\n') => `---\nname: helper notes\ndescription: about the helper\n${lines}---\n${body}`

describe('notePrivacy: a note marked private, however it is spelled', () => {
  const marked: [string, string][] = [
    ['plain', fm('private: true\n')],
    ['yes', fm('private: yes\n')],
    ['1', fm('private: 1\n')],
    ['a trailing comment', fm('private: true # family\n')],
    ['a space before the colon', fm('private : true\n')],
    ['capitals', fm('Private: true\n')],
    ['all capitals', fm('PRIVATE: TRUE\n')],
    ['a quoted key', fm('"private": true\n')],
    ['a single-quoted key', fm("'private': true\n")],
    ['a quoted value', fm('private: "true"\n')],
    ['on', fm('private: on\n')],
    ['any other value', fm('private: family\n')],
    ['null counts (fail closed)', fm('private: ~\n')],
    ['no space after the colon', fm('private:true\n')],
    ['under a metadata block', fm('metadata:\n  type: user\n  private: true\n')],
    ['under metadata, inline', fm('metadata: {type: user, private: true}\n')],
    ['under metadata, inline, first', fm('metadata: {private: yes}\n')],
    ['inline, quoted key', fm('metadata: {"Private": "on"}\n')],
    ['a list item', fm('flags:\n  - private: true\n')],
    ['a BOM before the first ---', `\uFEFF${fm('private: true\n')}`],
    ['a blank line before the first ---', `\n\n${fm('private: true\n')}`],
    ['closed with ...', '---\nname: x\nprivate: true\n...\nBody.\n'],
    ['Windows line ends', fm('private: true\n').replace(/\n/g, '\r\n')],
    ['tabs and spaces', fm('  private\t:\t true  \n')],
  ]
  for (const [what, text] of marked) {
    test(`private: ${what}`, () => {
      expect(notePrivacy(text)).toEqual({ private: true, why: MARKED_PRIVATE })
    })
  }

  test('frontmatter that never closes counts as private, and says why', () => {
    expect(notePrivacy('---\nname: x\ndescription: y\nBody without a closing line.\n')).toEqual({ private: true, why: UNCLOSED_FRONTMATTER })
    expect(UNCLOSED_FRONTMATTER).toMatch(/does not close/)
    // The head of a big note, cut before its frontmatter ends: the mark may be in the part not read.
    const head = `---\nname: big\ndescription: ${'x'.repeat(30000)}`.slice(0, 24 * 1024)
    expect(isNotePrivate(head)).toBe(true)
    expect(isNotePrivate('---')).toBe(true)
  })

  const notMarked: [string, string][] = [
    ['no mark', fm('metadata:\n  type: project\n')],
    ['false', fm('private: false\n')],
    ['no', fm('Private: No\n')],
    ['0', fm('private: 0\n')],
    ['off', fm('private: off # for now\n')],
    ['empty', fm('private:\n')],
    ['empty quotes', fm('private: ""\n')],
    ['quoted false', fm('"private": "false"\n')],
    ['inline false', fm('metadata: {type: user, private: false}\n')],
    ['another key that only starts with private', fm('private_notes: true\nprivately: yes\n')],
    ['a description that mentions privacy', fm('description2: how private notes work\n')],
    ['no frontmatter at all', 'Just a note.\nprivate: true\n'],
    ['an empty note', ''],
    ['private: true only in the body prose', fm('', 'Mark a note with private: true to keep it home.\n')],
    ['private: true only in a body code block', fm('', '```yaml\n---\nprivate: true\n---\n```\n')],
    ['a body that starts like frontmatter', fm('', '---\nprivate: true\n')],
    ['a heading first, then a --- rule', '# Title\n\n---\nprivate: true\n'],
  ]
  for (const [what, text] of notMarked) {
    test(`not private: ${what}`, () => {
      expect(notePrivacy(text)).toEqual({ private: false, why: null })
    })
  }

  test('frontmatter() still returns what it did for other callers', () => {
    // Unchanged: no BOM or blank-line tolerance, flat keys only.
    expect(frontmatter(`\uFEFF${fm('private: true\n')}`)).toEqual({})
    expect(frontmatter(fm('Private: true\n')).Private).toBe('true')
    expect(frontmatter(fm('private: true # family\n')).private).toBe('true # family')
  })
})

test('a file with old carriage-return line ends is read line by line too', () => {
  expect(isNotePrivate('---\rname: kids\rprivate: true\r---\rText\r')).toBe(true)
  expect(isNotePrivate('---\rname: plan\r---\rText\r')).toBe(false)
})

describe('notePrivacy: marks only a YAML parser reads, and the start of the note', () => {
  const marked: [string, string][] = [
    ['the value on the next line', fm('private:\n  true\n')],
    ['the value on the next line, under metadata', fm('metadata:\n  private:\n    yes\n')],
    ['an escaped key', fm('"priv\\u0061te": true\n')],
    ['an escaped key, all escaped', fm('"\\u0070\\u0072\\u0069\\u0076\\u0061\\u0074\\u0065": on\n')],
    ['a complex key', fm('? private\n: true\n')],
    ['a complex key, nested', fm('metadata:\n  ? Private\n  : true\n')],
    ['a block scalar value', fm('private: |\n  yes\n')],
    ['an alias', fm('base: &on true\nprivate: *on\n')],
    ['in a list of maps, value on the next line', fm('flags:\n  - private:\n      true\n')],
    ['a space before the opening ---', ` ---\nprivate:\n  true\n---\nBody.\n`],
    ['spaces after the opening ---', `---   \nprivate:\n  true\n---\nBody.\n`],
    ['a zero-width space before it', `\u200B${fm('private: true\n')}`],
    ['a zero-width joiner and a word joiner before it', `\u200D\u2060${fm('private: true\n')}`],
    ['two BOMs', `\uFEFF\uFEFF${fm('private: true\n')}`],
    ['BOMs, blank lines and spaces mixed', `\uFEFF \n\u200B\n\t  ${fm('private: true\n')}`],
  ]
  for (const [what, text] of marked) {
    test(`private: ${what}`, () => {
      expect(notePrivacy(text)).toEqual({ private: true, why: MARKED_PRIVATE })
    })
  }

  const notMarked: [string, string][] = [
    ['a description about a private beach', fm('title: Holiday\n').replace('about the helper', 'a private beach we liked')],
    ['a title that is the word Private', '---\ntitle: Private\nname: x\n---\nBody.\n'],
    ['a tag in a list', fm('tags: [private, family]\n')],
    ['a tag in a block list', fm('tags:\n  - private\n  - family\n')],
    ['a question in a description', fm('summary: is this private? not at all\n')],
    ['a value on the next line that says no', fm('private:\n  false\n')],
    ['a complex key that says no', fm('? private\n: off\n')],
    ['an escaped key that says no', fm('"priv\\u0061te": "no"\n')],
    ['an escaped key that is another word', fm('"pub\\u006cic": true\n')],
    ['a path with a backslash', fm('where: C:\\notes\\private\n')],
    ['private as a value of another key', fm('visibility: private\nkind: Private notes\n')],
    ['an explicit null', fm('metadata:\n  private:\n    null\n')],
  ]
  for (const [what, text] of notMarked) {
    test(`not private: ${what}`, () => {
      expect(notePrivacy(text)).toEqual({ private: false, why: null })
    })
  }

  test('when the header does not parse, a private key the line rule cannot read counts as private', () => {
    const broken = 'a: [unclosed\n'
    for (const yaml of [undefined, null] as const) {
      const ask = (t: string) => yaml === null ? notePrivacy(t, null) : notePrivacy(t)
      expect(ask(fm(`${broken}private:\n  true\n`)).private).toBe(true)
      expect(ask(fm(`${broken}? private\n: true\n`)).private).toBe(true)
      expect(ask(fm(`${broken}"priv\\u0061te": true\n`)).private).toBe(true)
      // Ordinary words still do not hide it.
      expect(ask(fm(`${broken}tags: [private]\ntitle: Private\n`)).private).toBe(false)
      expect(ask(fm(`${broken}summary: a private beach? yes\n`)).private).toBe(false)
    }
    // No parser at all, header that would parse: the same fallback.
    expect(notePrivacy(fm('private:\n  true\n'), null).private).toBe(true)
    expect(notePrivacy(fm('description2: a private beach\n'), null).private).toBe(false)
  })

  test('many aliases to one map are looked at once', () => {
    const rows = ['a: &a {x: 1, y: 2}']
    for (let i = 1; i < 30; i++) rows.push(`${String.fromCharCode(97 + (i % 26))}${i}: &n${i} [${Array(8).fill(i === 1 ? '*a' : `*n${i - 1}`).join(', ')}]`)
    const t0 = performance.now()
    expect(notePrivacy(fm(`${rows.join('\n')}\nprivate: no\n`)).private).toBe(false)
    expect(performance.now() - t0).toBeLessThan(2000)
  })

  test('1,000 notes are fast', () => {
    const notes: string[] = []
    for (let i = 0; i < 1000; i++) {
      const extra = i % 4 === 0 ? 'summary: a private beach? yes\n' : i % 4 === 1 ? 'metadata:\n  private:\n    false\n' : 'type: project\n'
      notes.push(fm(`${extra}tags: [a, b]\n`, `Body ${i}.\n`.repeat(40)))
    }
    const t0 = performance.now()
    for (const n of notes) notePrivacy(n)
    const ms = performance.now() - t0
    console.log(`notePrivacy over 1,000 notes: ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(500)
  })
})

test('docs/BRAIN.md says that a header that never closes, or is too long, counts as private', () => {
  const doc = readFileSync(join(import.meta.dir, '..', 'docs', 'BRAIN.md'), 'utf8').replace(/\s+/g, ' ')
  expect(doc).toContain('A note whose header never closes, or is longer than the part of the note that is read, counts as private and is left out.')
})

describe('notePrivacy: an opening line that holds more, look-alike keys, and headers no parser reads', () => {
  const PRIVATE: Record<string, string> = {
    'a comment after the opening ---': '--- # memory note\nprivate: true\n---\nbody',
    'a comment without a space': '--- #x\nprivate: true\n---\nbody',
    'four dashes': '----\nprivate: true\n---\nbody',
    'the key on the opening line': '---private: true\n---\nbody',
    'the key after a space on the opening line': '--- {private: true}\n---\nbody',
    'five dashes, never closed, naming the key': '-----\nprivate: true\nbody',
    'a tag, in a header that does not parse': '---\nmetadata:\n\t!!str private: true\n---\nbody',
    'an anchor, in a header that does not parse': '---\na:\n\tb: 1\n&k private: true\n---\nbody',
    'a padded quoted key, in a header that does not parse': '---\na:\n\tb: 1\n"private ": yes\n---\nbody',
    'a long tag, in a header that does not parse': '---\nmetadata:\n\t!<tag:yaml.org,2002:str> private: true\n---\nbody',
    'an escaped ? key, in a header that does not parse': '---\n? "\\x70rivate"\n: *x\n---\nbody',
    'a ... line before the key': '---\ntitle: a\n...\nprivate: true\n---\nbody',
    'a --- line with an invisible character before the key': '---\ntitle: a\n\u200B---\nprivate: true\n---\nbody',
    'a lone carriage return after the opening': '---\r---\nprivate: true\n---\nbody',
    'a lone carriage return and --- before the key': '---\ntitle: a\r---\nprivate: true\n---\nbody',
    'an escaped key inside a map, in a header that does not parse': '---\na:\n\tb: 1\nmetadata: {type: user, "priv\\u0061te": true}\n---\nbody',
    'a comment after the opening ---, never closed': '--- # memory note\ntitle: x\nbody',
    'a zero-width space in the key': '---\npri\u200Bvate: true\n---\nbody',
    'a soft hyphen in the key': '---\npri\u00ADvate: true\n---\nbody',
    'full-width letters': '---\n\uFF50\uFF52\uFF49\uFF56\uFF41\uFF54\uFF45: true\n---\nbody',
    'a line with only … does not close the header': '---\ntitle: x\n\u2026\nprivate: true\n---\nbody',
  }
  for (const [what, text] of Object.entries(PRIVATE)) test(`private: ${what}`, () => { expect(notePrivacy(text).private).toBe(true) })

  const OPEN: Record<string, string> = {
    'a drawn line on top of a note': '-----\nThe garden plan\nWater twice a week.',
    'a comment after the opening ---': '--- # memory note\ntitle: frost dates\n---\nbody',
    'private: false in a header that does not parse': '---\na:\n\tb: 1\nprivate: false\n---\nbody',
    'the word in a value, in a header that does not parse': '---\na:\n\tb: 1\ndescription: a private beach\n---\nbody',
    'a backslash in a value, in a header that does not parse': '---\nname: note-a\ndescription: Why: it broke twice\nfolder: "path C:\\\\tmp"\n---\nbody',
    'letters with accents': '---\ntitle: caf\u00E9 priv\u00E9\n---\nbody',
  }
  for (const [what, text] of Object.entries(OPEN)) test(`not private: ${what}`, () => { expect(notePrivacy(text).private).toBe(false) })
})

test('a long line of backslashes or escapes is no slower than any other', () => {
  for (const text of ['---\n{"' + '\\'.repeat(65_536) + '\n---', "---\n'" + '\\a'.repeat(32_768) + '\n---']) {
    const t = performance.now()
    notePrivacy(text)
    expect(performance.now() - t).toBeLessThan(500)
  }
})
