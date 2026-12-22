// How to turn HTTPS on, on the Sign-in & devices page while this computer has no certificate. Home's "How to turn it on"
// opens the page here (HTTPS_SETUP_PATH). It only says what to run: a certificate puts the computer's name in public
// logs, so the owner asks for it, at the computer.

import { useEffect } from 'react'
import type { TlsInfo } from '../api.ts'
import { Card } from '@/components/ui/card'
import { Command } from './bot-parts.tsx'
import { Section } from './Section.tsx'

const out = (href: string, text: string) => <a className="linkish" href={href} target="_blank" rel="noreferrer">{text}</a>

/** What is in the way, and what to do about it. */
const FIRST = {
  'no-tailscale': <>It can't be turned on here yet: the certificate comes from Tailscale, and Tailscale isn't on this computer. {out('https://tailscale.com/download', 'Install Tailscale')} and sign in first.</>,
  'not-running': <>It can't be turned on here yet: Tailscale is on this computer, but it isn't running or isn't signed in. Open it and sign in first.</>,
  'https-disabled': <>It can't be turned on here yet: HTTPS certificates are off for your Tailscale network. Switch them on once, on {out('https://login.tailscale.com/admin/dns', "Tailscale's DNS page")}.</>,
}

export function HttpsSetup({ setup }: { setup?: TlsInfo['setup'] }) {
  useEffect(() => { if (location.hash === '#https') document.getElementById('https')?.scrollIntoView() }, [])
  const first = setup && Object.hasOwn(FIRST, setup) ? FIRST[setup as keyof typeof FIRST] : null
  return (
    <div id="https">
      <Section title="HTTPS" testid="https-setup">
        <Card className="gap-2 px-4 [&>p]:m-0">
          <p className="small"><strong>Off.</strong> Voice from your phone and the phone app need it.</p>
          {first && <p className="small" data-testid="https-setup-first">{first}</p>}
          <p className="small">{first ? 'Then run this' : 'To turn it on, run this'} in a terminal on the computer this dashboard runs on:</p>
          <div><Command>seeyourai tls setup</Command></div>
          <p className="tiny faint">HTTPS starts by itself a few seconds later. The certificate puts this computer's Tailscale name in public certificate logs.</p>
          {setup === 'no-tailscale' && <p className="tiny faint">Without Tailscale: <code>seeyourai tls setup --self-signed</code>. Each browser warns once, and passkeys don't work.</p>}
        </Card>
      </Section>
    </div>
  )
}
