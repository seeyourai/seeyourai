// More (`/more`): the pages that are not one of the four places the navigation offers, each with
// one plain line on what it is for. The list is nav.ts MORE_ITEMS. Below it, when this dashboard
// offers an Android build (android-app.ts), a plain download link with its version.

import { useEffect, useState } from 'react'
import { Link } from '../components/bot-parts.tsx'
import { MORE_ITEMS, pageOf } from '../nav.ts'
import { ANDROID_LATEST_URL, androidLink, type AndroidLink } from '../android-app.ts'

/** The Android build this dashboard offers, asked once; null while asking and when there is none. */
function useAndroidLink(): AndroidLink | null {
  const [link, setLink] = useState<AndroidLink | null>(null)
  useEffect(() => {
    let live = true
    fetch(ANDROID_LATEST_URL, { credentials: 'same-origin', cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (live) setLink(androidLink(j)) }, () => {})
    return () => { live = false }
  }, [])
  return link
}

export function MoreView() {
  const android = useAndroidLink()
  return (
    <div className="more" data-testid="more">
      <div className="ph"><h1>More</h1></div>
      <div className="card more-list">
        {MORE_ITEMS.map(({ page, icon, blurb }) => {
          const p = pageOf(page)
          return (
            <Link key={page} className="more-row" to={p.path}>
              <span className="more-ic" aria-hidden>{icon}</span>
              <span className="t">
                <span className="n">{p.label}</span>
                <span className="s">{blurb}</span>
              </span>
              <span className="more-go" aria-hidden>›</span>
            </Link>
          )
        })}
      </div>
      {android && (
        <div className="card more-list mt-3">
          <a className="more-row" href={android.href} download={android.download} data-testid="android-app">
            <span className="more-ic" aria-hidden>📱</span>
            <span className="t">
              <span className="n">{android.label}</span>
              <span className="s">Version {android.versionName}: install it once, then it updates itself from here</span>
            </span>
            <span className="more-go" aria-hidden>↓</span>
          </a>
        </div>
      )}
    </div>
  )
}
