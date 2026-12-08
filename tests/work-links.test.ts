// Where "Working on now" and "Queue" lead, and how a bot is reached from them (work-links.ts).

import { describe, expect, test } from 'bun:test'
import { botUrl, cardUrl, dashboardUrl, reachOf, type PeerAddr } from '../src/ui/work-links.ts'

const peers: PeerAddr[] = [
  { name: 'demo-host', ip: '10.0.0.1', port: 4300, self: true },
  { name: 'demo-mac', ip: '10.0.0.7', port: 4300 },
  { name: 'odd', ip: 'not-an-ip', port: 4300 },
  { name: 'noport', ip: '10.0.0.9', port: 0 },
  { name: 'asleep', ip: '10.0.0.8', port: 4300, reachable: false },
]

describe('a computer that reports an https address', () => {
  const withUrl: PeerAddr[] = [
    { name: 'demo-mac', ip: '10.0.0.7', port: 4300, url: 'https://demo-mac.example.ts.net:4301' },
    { name: 'bad', ip: '10.0.0.8', port: 4300, url: 'http://10.0.0.8:4300' },
    { name: 'no-ip', ip: 'x', port: 0, url: 'https://no-ip.example.ts.net' },
  ]
  test('is linked there, not on its address', () => {
    expect(dashboardUrl('demo-mac', '/bot/a/board', withUrl)).toBe('https://demo-mac.example.ts.net:4301/bot/a/board')
    expect(cardUrl({ bot: 'a', host: 'demo-mac' }, 'TASK-1', withUrl)).toBe('https://demo-mac.example.ts.net:4301/bot/a/task/TASK-1')
    expect(dashboardUrl('no-ip', '/x', withUrl)).toBe('https://no-ip.example.ts.net/x')
  })
  test('one that reports an unusable address is linked as before', () => {
    expect(dashboardUrl('bad', '/x', withUrl)).toBe('http://10.0.0.8:4300/x')
  })
  test('one that reports none is linked as before', () => {
    expect(dashboardUrl('demo-mac', '/x', peers)).toBe('http://10.0.0.7:4300/x')
  })
})

describe('a bot on another computer', () => {
  test('is linked on that computer\'s own dashboard, at the same path, host name in any case', () => {
    expect(dashboardUrl('demo-mac', '/bot/homebot/task/TASK-1', peers)).toBe('http://10.0.0.7:4300/bot/homebot/task/TASK-1')
    expect(dashboardUrl('DEMO-MAC', '/x', peers)).toBe('http://10.0.0.7:4300/x')
  })
  test('is not linked when its computer is unknown, has no usable address, or is this one named as another', () => {
    expect(dashboardUrl('nowhere', '/x', peers)).toBeUndefined()
    expect(dashboardUrl('demo-mac', '/x', undefined)).toBeUndefined()
    expect(dashboardUrl('odd', '/x', peers)).toBeUndefined()
    expect(dashboardUrl('noport', '/x', peers)).toBeUndefined()
    expect(dashboardUrl('demo-host', '/x', peers)).toBeUndefined()
  })
  test('a bot here keeps the path as it is, with no peers needed', () => {
    expect(dashboardUrl(undefined, '/bot/helperbot/board', undefined)).toBe('/bot/helperbot/board')
  })
  test('cards and bots', () => {
    expect(cardUrl({ bot: 'helperbot' }, 'TASK 7')).toBe('/bot/helperbot/task/TASK%207')
    expect(cardUrl({ bot: 'helperbot' }, '')).toBeUndefined()
    expect(cardUrl({ bot: 'homebot', host: 'demo-mac' }, 'T-1', peers)).toBe('http://10.0.0.7:4300/bot/homebot/task/T-1')
    expect(botUrl({ bot: 'helperbot' })).toBe('/bot/helperbot/board')
    expect(botUrl({ bot: 'homebot', host: 'demo-mac' })).toBeUndefined()
  })
})

describe('Call and Text', () => {
  test('a bot here: Call is Talk, Text is its chat', () => {
    expect(reachOf({ bot: 'helperbot' })).toEqual({ call: '/talk?bot=helperbot&call=1', text: '/bot/helperbot' })
  })
  test('a bot on another computer is talked to through this dashboard as bot@host', () => {
    expect(reachOf({ bot: 'homebot', host: 'demo-mac' }, peers)).toEqual({ call: '/talk?bot=homebot%40demo-mac&call=1', text: '/talk?bot=homebot%40demo-mac' })
  })
  test('a computer that is not answering cannot be called or texted', () => {
    expect(reachOf({ bot: 'homebot', host: 'asleep' }, peers)).toBeNull()
  })
})
