import { describe, expect, test } from 'bun:test'
import { isNotePrivate, MARKED_PRIVATE, notePrivacy, UNCLOSED_FRONTMATTER } from '../src/lib/bot/note-private.ts'
import { frontmatter } from '../src/lib/bot/inspect.ts'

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
