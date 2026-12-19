import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBrowserCli } from '../src/commands/browser-cli.ts'

const temps: string[] = []
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seeyourai-browser-cli-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

describe('seeyourai browser CLI', () => {
  test('prints CDP ws endpoint for --bot or BOT_NAME and stops browser', async () => {
    const home = makeTemp()
    const botsDir = join(home, 'bots')
    const botDir = join(home, 'repos', 'helperbot')
    mkdirSync(botsDir, { recursive: true })
    mkdirSync(botDir, { recursive: true })
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=echo\n`)

    const calls: string[] = []
    const fakeFetch = async (url: string) => {
      calls.push(url)
      if (url.endsWith('/browser/endpoint')) {
        return Response.json({ bot: 'helperbot', wsEndpoint: 'ws://127.0.0.1:41234/devtools/browser/abc', running: true })
      }
      return Response.json({ bot: 'helperbot', stopped: true })
    }

    const r1 = await runBrowserCli(['endpoint', '--bot', 'helperbot'], {
      home,
      env: {},
      cwd: home,
      port: 4300,
      owner: async () => 'ours',
      fetch: fakeFetch,
    })
    expect(r1).toEqual({ text: 'ws://127.0.0.1:41234/devtools/browser/abc', code: 0 })

    const r2 = await runBrowserCli(['stop'], {
      home,
      env: { BOT_NAME: 'helperbot' },
      cwd: home,
      port: 4300,
      owner: async () => 'ours',
      fetch: fakeFetch,
    })
    expect(r2).toEqual({ text: 'stopped browser for helperbot', code: 0 })
    expect(calls).toEqual([
      'http://127.0.0.1:4300/api/bot/helperbot/browser/endpoint',
      'http://127.0.0.1:4300/api/bot/helperbot/browser/stop',
    ])
  })

  test('sites prints the names only, and how to ask the owner for another', async () => {
    const home = makeTemp()
    mkdirSync(join(home, 'bots'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'repos', 'helperbot')}\nBOT_CMD=echo\n`)
    const calls: { url: string; method?: string }[] = []
    let answer: unknown = { bot: 'helperbot', sites: ['example.com', 'other.test'], signingIn: false }
    const deps = {
      home, env: { BOT_NAME: 'helperbot' }, cwd: home, port: 4300, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => { calls.push({ url, method: init?.method }); return Response.json(answer) },
    }
    const r = await runBrowserCli(['sites'], deps)
    expect(r.code).toBe(0)
    expect(r.text).toContain('  example.com\n  other.test')
    expect(r.text).toContain('Sign in to a site')
    expect(calls).toEqual([{ url: 'http://127.0.0.1:4300/api/bot/helperbot/browser/sites', method: 'POST' }])
    answer = { bot: 'helperbot', sites: [], signingIn: true }
    const none = await runBrowserCli(['sites'], deps)
    expect(none.text).toStartWith("The owner has not signed helperbot's browser in to any site.")
    expect(none.text).toContain('The owner is signing in to a site right now')
  })
})
