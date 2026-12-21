// A template folder is copied with `.claude/skills -> ../.agents/skills` still a RELATIVE link
// into the copy: not dereferenced into a second set of files, not dropped, not pointing back
// at the template.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { lstatSync, readdirSync, readlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyFolder, copyFolderSync } from '../src/lib/core/copy-folder.ts'
import { mkdtempSync } from './tmp'

const REPO = join(import.meta.dir, '..')
const TEMPLATE = join(REPO, 'examples', 'demo', 'seed', 'bots', 'tripbot', 'brain')
let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'syai-copy-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

function expectLinkedSkills(dir: string): void {
  const link = join(dir, '.claude', 'skills')
  expect(lstatSync(link).isSymbolicLink()).toBe(true)
  expect(readlinkSync(link)).toBe('../.agents/skills')
  expect(readdirSync(link)).toEqual(['packing-list'])
  expect(lstatSync(join(dir, '.agents', 'skills', 'packing-list')).isDirectory()).toBe(true)
}

describe('copying a template folder', () => {
  test('the shipped layout: .claude/skills is a relative link to ../.agents/skills', () => {
    for (const d of [REPO, TEMPLATE, join(REPO, 'examples', 'demo', 'seed', 'bots', 'gardenbot', 'brain')]) {
      expect(readlinkSync(join(d, '.claude', 'skills'))).toBe('../.agents/skills')
    }
    expect(lstatSync(join(TEMPLATE, 'AGENTS.md')).isFile()).toBe(true)
  })

  test('copyFolderSync keeps the link relative, into the copy', () => {
    const dst = join(root, 'bot')
    copyFolderSync(TEMPLATE, dst)
    expectLinkedSkills(dst)
    expect(lstatSync(join(dst, 'AGENTS.md')).isFile()).toBe(true)
  })

  test('copyFolder (async, a move across disks) does the same', async () => {
    const dst = join(root, 'bot')
    await copyFolder(TEMPLATE, dst)
    expectLinkedSkills(dst)
  })
})
