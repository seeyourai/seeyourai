// More (`/more`): the pages that are not one of the four places the navigation offers, each with
// one plain line on what it is for. The list is nav.ts MORE_ITEMS; nothing is fetched.

import { Link } from '../components/bot-parts.tsx'
import { MORE_ITEMS, pageOf } from '../nav.ts'

export function MoreView() {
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
    </div>
  )
}
