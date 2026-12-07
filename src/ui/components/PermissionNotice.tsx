// Under a bot's title on every tab of its page: a bot that still skips all permission checks only
// because auto mode would not work on its model (the owner decides, in Settings → Permissions),
// and a permission change that waits for its next restart (lib/bot/permission-label.ts).

import type { PermissionSummary } from '../../lib/bot/permission-label.ts'
import { permissionPendingText } from '../../lib/bot/permission-label.ts'
import { Link } from './bot-parts.tsx'

export function PermissionNotice({ permissions, settings }: {
  permissions: PermissionSummary | undefined
  /** Where its Permissions setting is; absent on the Settings tab itself. */
  settings?: string
}) {
  const pending = permissionPendingText(permissions)
  if (!permissions?.warning && !pending) return null
  return (
    <div className="mb-3 flex flex-col gap-2" data-testid="permission-notice">
      {permissions?.warning && (
        <div className="attn warn" data-testid="permission-warning">
          <span className="attn-ic" aria-hidden>⚠️</span>
          <span className="t">
            <b>Skips all permission checks</b>
            <span className="small muted">{permissions.warning}</span>
          </span>
          {settings && <Link className="btn slim ghost" to={settings}>Decide</Link>}
        </div>
      )}
      {pending && <div className="small muted" data-testid="permission-pending">{pending}</div>}
    </div>
  )
}
