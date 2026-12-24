// Does this computer have a real graphics device? Every Apple-silicon Mac does. On Linux: an NVIDIA, AMD or Intel display
// device, or NVIDIA's own device file; a virtual machine's emulated display is not one.
import { constants } from 'node:fs'
import { access, readdir, readFile, readlink, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

const GPU_VENDORS = new Set(['0x10de', '0x1002', '0x8086'])

export async function hasGpu(o: { platform: string; arch: string; /** Tests point these at a fake tree. */ sys?: string; dev?: string }): Promise<boolean> {
  if (o.platform === 'darwin') return o.arch === 'arm64'
  if (o.platform !== 'linux') return false
  if (await stat(join(o.dev ?? '/dev', 'nvidia0')).then(() => true, () => false)) return true
  const drm = join(o.sys ?? '/sys', 'class', 'drm')
  for (const name of await readdir(drm).catch(() => [] as string[])) {
    if (!/^card\d+$/.test(name)) continue
    const vendor = await readFile(join(drm, name, 'device', 'vendor'), 'utf8').catch(() => '')
    if (GPU_VENDORS.has(vendor.trim().toLowerCase())) return true
  }
  return false
}

/** What a check's sandbox on Linux gets of the computer's graphics card (setup-bwrap.ts): each thing by its own name, never a folder of /dev or /sys. */
export interface LinuxCard {
  /** Device files: render nodes, or NVIDIA's own. */
  devices: string[]
  /** Read-only: the few files the driver's library reads to learn which card a render node is. */
  files: string[]
  /** Made anew inside, empty: it looks whether they are there, not into them. */
  dirs: string[]
  links: { at: string; to: string }[]
}

const PCI_FILES = ['vendor', 'device', 'subsystem_vendor', 'subsystem_device', 'revision', 'uevent']
/** Drivers a check is never given. nouveau (the free driver for NVIDIA cards) ends the browser's channel under a heavy page, and the page loses its drawing for good. */
const UNSTABLE_DRIVERS = new Set(['nouveau'])
/** Where a driver's library looks for its settings, beside what is in /usr. */
const CARD_ETC = ['/etc/vulkan/icd.d', '/etc/glvnd/egl_vendor.d']

/**
 * The graphics card a check may draw with on Linux, or in `why` what keeps it from one that is there, with the command that changes it.
 * Only render nodes (/dev/dri/renderD*), which draw and cannot drive the display as card* can; with NVIDIA's own driver its control
 * and card files, never nvidia-modeset, which can. `sys`, `dev`, `group`: tests point them at a fake tree.
 */
export async function linuxCard(o: { sys?: string; dev?: string; group?: string } = {}): Promise<{ card: LinuxCard | null; why?: string }> {
  const dev = o.dev ?? '/dev'
  const drm = join(o.sys ?? '/sys', 'class', 'drm')
  const opens = (p: string) => access(p, constants.R_OK | constants.W_OK).then(() => true, () => false)
  const text = (p: string) => readFile(p, 'utf8').then(t => t.trim(), () => '')
  const card: LinuxCard = { devices: [], files: [], dirs: [], links: [] }
  let why: string | undefined
  let unstable: string | undefined
  for (const name of (await readdir(drm).catch(() => [] as string[])).filter(n => /^renderD\d+$/.test(n)).sort()) {
    const number = await text(join(drm, name, 'dev'))
    if (!GPU_VENDORS.has((await text(join(drm, name, 'device', 'vendor'))).toLowerCase()) || !/^\d+:\d+$/.test(number)) continue
    const driver = basename(await readlink(join(drm, name, 'device', 'driver')).catch(() => ''))
    if (UNSTABLE_DRIVERS.has(driver)) {
      unstable ??= `this computer has a graphics card (${name}, driver ${driver}), but that driver stops under heavy 3D, so checks do not use it. NVIDIA's own driver can be used`
      continue
    }
    const node = join(dev, 'dri', name)
    const needed = driver !== 'nvidia' ? [] : [join(dev, 'nvidiactl'), ...(await readdir(dev).catch(() => [] as string[])).filter(n => /^nvidia\d+$/.test(n)).sort().map(n => join(dev, n))]
    const there = `this computer has a graphics card (${name}, driver ${driver || 'unknown'}), but`
    if (driver === 'nvidia' && (needed.length < 2 || !await stat(needed[0]!).catch(() => null))) { why ??= `${there} the driver's device files are not there. Once, on that computer: sudo systemctl enable --now nvidia-persistenced`; continue }
    const st = await stat(node).catch(() => null)
    if (!st) { why ??= `${there} its device file ${node} is not there`; continue }
    const shut = (await Promise.all([node, ...needed].map(async p => await opens(p) ? null : p))).find(p => p !== null)
    if (shut) {
      const gid = (await stat(shut).catch(() => st)).gid
      const group = (await text(o.group ?? '/etc/group')).split('\n').map(l => l.split(':')).find(g => g[2] === String(gid))?.[0]
      why ??= `${there} the worker may not open ${shut}.${group && gid !== 0 ? ` Once, on that computer: sudo usermod -aG ${group} "$USER", then restart it` : ''}`
      continue
    }
    // The way the library looks: by the node's number, then what the device beside it is.
    const at = `/sys/dev/char/${number}`
    card.devices.push(node, ...needed.filter(p => !card.devices.includes(p)))
    card.files.push(`${at}/uevent`, ...PCI_FILES.map(f => `${at}/device/${f}`))
    card.dirs.push(`${at}/device/drm/${name}`)
    card.links.push({ at: `${at}/device/subsystem`, to: '../../../../bus/pci' })
  }
  if (card.devices.length) return { card: { ...card, files: [...card.files, ...CARD_ETC] } }
  why ??= unstable // a card the owner can open with one command is said first
  if (!why && await hasGpu({ platform: 'linux', arch: '', ...o })) why = 'this computer has a graphics card, but no driver offers it for drawing (/dev/dri/renderD*)'
  return { card: null, ...(why ? { why } : {}) }
}
