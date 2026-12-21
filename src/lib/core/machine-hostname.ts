// This computer's short host name, as the Remote Control session name uses it.

export async function machineHostname(): Promise<string> {
  const { execCapture } = await import('./proc.ts')
  const scutil = await execCapture(['scutil', '--get', 'LocalHostName'])
  if (scutil.code === 0 && scutil.stdout) return scutil.stdout
  const hn = await execCapture(['hostname', '-s'])
  return hn.code === 0 ? hn.stdout : 'localhost'
}

