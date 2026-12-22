// The system-call filter of a job's setup step on Linux (setup-bwrap.ts), for the ways out no namespace closes:
//
//   socket(AF_VSOCK)              a virtual machine's own line to its host, and to services that listen on it
//   io_uring                      opens sockets (and more) without the calls a filter sees
//   keyctl, add_key, request_key  the kernel keyring of the worker's session, which every process under it inherits
//
// bwrap loads it (`--seccomp FD`) as its last act before the command, so everything setup starts has it and nothing can take it
// off. It is a classic BPF program, made here: a few loads and compares, so no library is needed. The architecture is checked
// before anything else, as call numbers mean nothing without it: a call made as another one (32-bit code on a 64-bit computer)
// ends the process, and x32 calls (x64 with a bit set in the number) are refused. Refused calls answer EPERM, as under Docker.

import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The descriptor bwrap reads the filter from. bwrap stops when nothing is there, so a caller that forgets it gets no setup, never an open one. */
export const SETUP_SECCOMP_FD = 4

interface Arch { audit: number; socket: number; refused: number[]; x32?: true }
const IO_URING = [425, 426, 427] // setup, enter, register: the same number everywhere
const ARCHS: Partial<Record<string, Arch>> = {
  x64: { audit: 0xc000003e, socket: 41, refused: [248, 249, 250, ...IO_URING], x32: true }, // add_key, request_key, keyctl
  arm64: { audit: 0xc00000b7, socket: 198, refused: [217, 218, 219, ...IO_URING] },
}

const AF_VSOCK = 40
const X32_BIT = 0x40000000
// struct seccomp_data: the call's number, the architecture, the instruction pointer, then six 64-bit arguments (little-endian here).
const NR = 0, ARCH = 4, ARG0_LOW = 16
const LD = 0x20 /* BPF_LD|W|ABS */, JEQ = 0x15 /* BPF_JMP|JEQ|K */, JGE = 0x35 /* BPF_JMP|JGE|K */, RET = 0x06 /* BPF_RET|K */
export const SECCOMP_KILL = 0x80000000, SECCOMP_ALLOW = 0x7fff0000, SECCOMP_EPERM = 0x00050001

/** The filter as the kernel reads it (struct sock_filter[]), or null for an architecture it is not written for. */
export function setupFilter(arch: string = process.arch): Buffer | null {
  const a = ARCHS[arch]
  if (!a) return null
  type Op = [code: number, k: number, yes?: 'deny' | 'allow', no?: 'deny' | 'allow']
  const checks: Op[] = [
    [LD, NR],
    ...(a.x32 ? [[JGE, X32_BIT, 'deny'] as Op] : []),
    ...a.refused.map((n): Op => [JEQ, n, 'deny']),
    [JEQ, a.socket, undefined, 'allow'],
    // The kernel takes the family as an int, so only the low half of the argument counts.
    [LD, ARG0_LOW],
    [JEQ, AF_VSOCK, 'deny', 'allow'],
  ]
  const allow = 3 + checks.length
  const at = { allow, deny: allow + 1 }
  const out = Buffer.alloc((allow + 2) * 8)
  const put = (i: number, code: number, jt: number, jf: number, k: number) => { out.writeUInt16LE(code, i * 8); out.writeUInt8(jt, i * 8 + 2); out.writeUInt8(jf, i * 8 + 3); out.writeUInt32LE(k, i * 8 + 4) }
  put(0, LD, 0, 0, ARCH)
  put(1, JEQ, 1, 0, a.audit)
  put(2, RET, 0, 0, SECCOMP_KILL)
  checks.forEach(([code, k, yes, no], n) => {
    const i = n + 3
    put(i, code, yes ? at[yes] - i - 1 : 0, no ? at[no] - i - 1 : 0, k)
  })
  put(at.allow, RET, 0, 0, SECCOMP_ALLOW)
  put(at.deny, RET, 0, 0, SECCOMP_EPERM)
  return out
}

/** The filter, open for reading, for ONE start of bwrap (a child's `stdio[SETUP_SECCOMP_FD]`). The file has no name any more; the caller closes the descriptor. */
export function openSetupFilter(): number {
  const filter = setupFilter()
  if (!filter) throw new Error(`no system-call filter for ${process.arch}`)
  const dir = mkdtempSync(join(tmpdir(), 'syai-filter-'))
  try {
    const f = join(dir, 'filter')
    writeFileSync(f, filter, { flag: 'wx', mode: 0o600 })
    return openSync(f, 'r')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

/** Use the filter's descriptor for one start of bwrap; closed after, whatever happens. */
export function withSetupFilter<T>(start: (fd: number) => T): T {
  const fd = openSetupFilter()
  try { return start(fd) } finally { closeSync(fd) }
}
