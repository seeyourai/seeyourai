// The owner's "Signed in" list for an agent's browser: the sites signed in to in sign-in mode, what the profile still
// keeps for each (a cookie count, never a value), Sign out per site, and Forget everything. Both are checked by the
// daemon after, and the answer is shown as it came.

import { useCallback, useEffect, useState } from 'react'
import { KeyRoundIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api, ApiError, type BrowserSitesReply } from '../api.ts'
import { ago } from '../unread-glance.ts'
import { alsoText, signOutResultText, siteTimes } from './browser-sign-in.ts'

export function BrowserSignIns({ bot, onSignIn, refreshKey = 0 }: { bot: string; onSignIn: () => void; refreshKey?: number }) {
  const [data, setData] = useState<BrowserSitesReply | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)

  const load = useCallback(() => {
    api.browserSites(bot).then(d => { setData(d); setError(null) }).catch(e => setError(e instanceof ApiError || e instanceof Error ? e.message : String(e)))
  }, [bot])
  useEffect(() => { load() }, [load, refreshKey])

  const act = async (key: string, run: () => Promise<string>) => {
    setBusy(key)
    setConfirm(null)
    setResult(null)
    try { setResult(await run()) } catch (e) { setResult(e instanceof Error ? e.message : String(e)) } finally { setBusy(null); load() }
  }

  const now = Date.now()
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3" data-testid="browser-sign-ins">
      <div className="flex items-start gap-2">
        <KeyRoundIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-sm font-medium text-foreground">Signed in</p>
          <p className="m-0 text-xs text-muted-foreground">Sites you signed this agent in to. It can do there whatever you can.</p>
        </div>
        {!data?.lockedDown && (
          <Button type="button" size="sm" className="shrink-0" disabled={Boolean(data?.signingIn)} onClick={onSignIn}>Sign in to a site</Button>
        )}
      </div>
      {error && <p className="m-0 text-xs text-destructive" role="status">{error}</p>}
      {data?.problem && <p className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-xs text-foreground" role="status">{data.problem}</p>}
      {data?.lockedDown && <p className="m-0 text-xs text-muted-foreground" role="status">{data.sites.length ? 'This agent is locked down, but its browser still holds these sign-ins from before. Forget everything removes them; until then it cannot use its browser.' : 'This agent is locked down, so it cannot be signed in to websites.'}</p>}
      {data && !data.lockedDown && data.sites.length === 0 && (
        <p className="m-0 text-xs text-muted-foreground" role="status">Not signed in anywhere yet. Sign in to a site and the agent can use it after.</p>
      )}
      {data && data.sites.length > 0 && (
        <ul className="m-0 flex list-none flex-col divide-y divide-border rounded-md border border-border p-0">
          {data.sites.map(row => (
            <li key={row.site} className="m-0 flex items-center gap-2 px-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate font-mono text-sm text-foreground">{row.site}</p>
                <p className="m-0 text-xs text-muted-foreground">{row.state}</p>
                <p className="m-0 text-xs text-muted-foreground">{siteTimes(row, iso => ago(iso, now))}</p>
                {row.also && row.also.length > 0 && <p className="m-0 text-xs text-muted-foreground">{alsoText(row.also)}</p>}
                {row.alsoUnknown && <p className="m-0 text-xs text-muted-foreground">Could not check which other sites were signed in to. Forget everything clears them all.</p>}
              </div>
              <Button
                type="button"
                size="sm"
                variant={confirm === row.site ? 'destructive' : 'outline'}
                className="shrink-0"
                disabled={busy !== null || Boolean(data.signingIn)}
                onClick={() => confirm === row.site
                  ? void act(row.site, async () => signOutResultText(await api.browserSignOut(bot, row.site)))
                  : setConfirm(row.site)}
              >
                {busy === row.site ? 'Signing out…' : confirm === row.site ? 'Sign out?' : 'Sign out'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {result && <p className="m-0 text-xs text-foreground" role="status">{result}</p>}
      {data && (!data.lockedDown || data.sites.length > 0) && (
        <div className="mt-auto flex flex-col gap-1 border-t border-border pt-3">
          <Button
            type="button"
            size="sm"
            variant={confirm === '*' ? 'destructive' : 'outline'}
            className="self-start"
            disabled={busy !== null || Boolean(data.signingIn)}
            onClick={() => confirm === '*'
              ? void act('*', async () => { await api.browserForget(bot); return 'Everything is forgotten: the profile, its sign-ins and its cookies are gone, and checked.' })
              : setConfirm('*')}
          >
            {busy === '*' ? 'Forgetting…' : confirm === '*' ? 'Forget everything? This signs out of every site' : 'Forget everything'}
          </Button>
          <p className="m-0 text-xs text-muted-foreground">Removes this agent's whole browser profile: every sign-in, cookie and saved page data here. To end a sign-in everywhere, also sign out of other devices on the site itself.</p>
        </div>
      )}
    </div>
  )
}
