import { describe, expect, test } from 'bun:test'
import { checkLaunchPlugins, missingPluginAlert } from '../src/lib/channels/plugin-check.ts'
import { TELEGRAM_PLUGIN, type PluginState } from '../src/lib/claude/plugins.ts'

const TG = `plugin:${TELEGRAM_PLUGIN}`
const CMD = `claude --dangerously-skip-permissions --channels ${TG} --dangerously-load-development-channels server:mail server:web`

/** A launch's world: what is installed, the latch file, the log and what the operator was told. */
function world(state: PluginState) {
  const w = { state, latch: '', logged: [] as string[], told: [] as string[], reads: 0, sendFails: false }
  const io = {
    log: async (m: string) => void w.logged.push(m),
    tell: async (t: string) => { if (w.sendFails) throw new Error('offline'); w.told.push(t) },
    readLatch: async () => w.latch,
    writeLatch: async (t: string | null) => { w.latch = t ?? '' },
  }
  const plugins = async () => { w.reads++; return () => w.state }
  const run = (cmd = CMD) => checkLaunchPlugins('pip', cmd, '/srv/pip', plugins, io)
  return { w, run }
}

describe('checkLaunchPlugins', () => {
  test('all installed: nothing said, the channel check watches BOT_CMD as it is', async () => {
    const { w, run } = world('installed')
    expect(await run()).toEqual({ problems: [], watch: CMD })
    expect([w.logged, w.told]).toEqual([[], []])
  })

  test('no plugin channel: the plugins are not even read', async () => {
    const { w, run } = world('missing')
    expect((await run('claude --dangerously-load-development-channels server:mail')).problems).toEqual([])
    expect(w.reads).toBe(0)
  })

  test('missing: logged at every launch, the operator told once, and the channel left out of the check', async () => {
    const { w, run } = world('missing')
    const r = await run()
    expect(r.watch).not.toContain('telegram')
    expect(r.watch).toContain('server:mail')
    expect(w.logged[0]).toContain('NOT INSTALLED')
    expect(w.told).toHaveLength(1)
    expect(w.told[0]).toContain(`claude plugin install ${TELEGRAM_PLUGIN} --scope user`)
    expect(w.told[0]).toContain('seeyourai bot restart pip')
    await run()
    expect(w.logged).toHaveLength(2)
    expect(w.told).toHaveLength(1)
  })

  test('fixed: the latch is cleared, so a later break is told again', async () => {
    const { w, run } = world('missing')
    await run()
    w.state = 'installed'
    expect((await run()).watch).toBe(CMD)
    expect(w.latch).toBe('')
    w.state = 'disabled'
    await run()
    expect(w.told).toHaveLength(2)
    expect(w.told[1]).toContain('claude plugin enable')
  })

  test('a different problem is told again', async () => {
    const { w, run } = world('missing')
    await run()
    w.state = 'disabled'
    await run()
    expect(w.told).toHaveLength(2)
  })

  test('a send that fails is not latched: the next launch tries again', async () => {
    const { w, run } = world('missing')
    w.sendFails = true
    await run()
    expect(w.latch).toBe('')
    w.sendFails = false
    await run()
    expect(w.told).toHaveLength(1)
  })

  test('the alert names the plugin and why it matters', () => {
    const text = missingPluginAlert('pip', [{ spec: TG, plugin: TELEGRAM_PLUGIN, state: 'missing', fix: 'X' }])
    expect(text).toContain('pip: telegram is on, but its plugin is missing')
    expect(text).toContain('cannot receive messages')
  })
})
