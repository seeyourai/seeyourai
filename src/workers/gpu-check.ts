// Does this computer have a real graphics device? Every Apple-silicon Mac does. On Linux: an NVIDIA, AMD or Intel display
// device, or NVIDIA's own device file; a virtual machine's emulated display is not one.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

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
