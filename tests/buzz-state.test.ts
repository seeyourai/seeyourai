// What the dashboard says about each agent's Buzz (src/ui/buzz-state.ts).
import { describe, expect, test } from 'bun:test'
import { buzzPluginStep, buzzRowState, restartsUnderWay } from '../src/ui/buzz-state.ts'

const base = { wanted: false, on: false, refusal: null, listening: false, restartNeeded: false }

describe('buzzRowState', () => {
  test('off and not wanted says nothing', () => {
    expect(buzzRowState(base)).toBeNull()
  })
  test('on: connected, needing a restart, or waiting for the agent to start', () => {
    expect(buzzRowState({ ...base, wanted: true, on: true, listening: true })).toEqual({ tone: 'ok', text: 'Connected' })
    expect(buzzRowState({ ...base, wanted: true, on: true, restartNeeded: true })).toEqual({ tone: 'warn', text: 'Restart needed' })
    expect(buzzRowState({ ...base, wanted: true, on: true })).toEqual({ tone: 'outline', text: 'On, loads at its next start' })
  })
  test('wanted but not in place, or not possible for this agent', () => {
    expect(buzzRowState({ ...base, wanted: true })).toEqual({ tone: 'warn', text: 'Not applied' })
    expect(buzzRowState({ ...base, wanted: true, refusal: 'it runs on another model provider' })).toEqual({ tone: 'outline', text: 'Not possible' })
  })
})

describe('a restart for Buzz', () => {
  test('says where it stands, before anything else', () => {
    const on = { ...base, wanted: true, on: true, restartNeeded: true }
    expect(buzzRowState({ ...on, restart: { phase: 'waiting' } })).toMatchObject({ tone: 'warn', text: 'Restarting soon…', busy: true })
    expect(buzzRowState({ ...on, restart: { phase: 'restarting' } })).toMatchObject({ text: 'Restarting…', busy: true })
    expect(buzzRowState({ ...on, restart: { phase: 'connecting' } })).toMatchObject({ text: 'Connecting…', busy: true })
    expect(buzzRowState({ ...on, restart: { phase: 'failed', error: 'it is busy' } })).toEqual({ tone: 'destructive', text: 'Restart failed', detail: 'it is busy' })
  })
  test('then Connected, and an agent taken off says restarted, not connecting', () => {
    expect(buzzRowState({ ...base, wanted: true, on: true, listening: true, restart: null })).toEqual({ tone: 'ok', text: 'Connected' })
    expect(buzzRowState({ ...base, restart: { phase: 'connecting' } })).toMatchObject({ text: 'Restarted' })
    expect(buzzRowState({ ...base, restartNeeded: true })).toEqual({ tone: 'warn', text: 'Restart needed' })
  })
  test('the panel looks more often while one is under way, not for a failure', () => {
    expect(restartsUnderWay([{ restart: null }, { restart: { phase: 'waiting' } }])).toBe(true)
    expect(restartsUnderWay([{ restart: { phase: 'failed' } }, {}])).toBe(false)
  })
})

describe('the step in Buzz', () => {
  const st = { plugin: { dir: '/home/demo/.seeyourai/buzz/plugin', shown: '~/.seeyourai/buzz/plugin' }, listener: false, agents: [{ on: true }] }
  test('shown once an agent is on, connected when the plugin beats', () => {
    expect(buzzPluginStep(st)).toEqual({ show: true, connected: false, dir: st.plugin.dir, shown: '~/.seeyourai/buzz/plugin' })
    expect(buzzPluginStep({ ...st, listener: true }).connected).toBe(true)
  })
  test('not shown with nothing on', () => {
    expect(buzzPluginStep({ ...st, agents: [{ on: false }] }).show).toBe(false)
    expect(buzzPluginStep({ ...st, plugin: null }).show).toBe(false)
  })
})
