// Under a bot's title on every tab of its page: a bot that still skips all permission checks only
// because auto mode would not work on its model (the owner decides, in Settings → Permissions),
// and a permission change that waits for its next restart (agent-settings/permission-label.ts).

import { type PermissionSummary, permissionPendingText } from '../../agent-settings/view.ts'
import { Link } from './bot-parts.tsx'
import { AttentionCard } from './AttentionCard.tsx'
import { Button } from './ui/button.tsx'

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
        <AttentionCard
          tone="warn" testid="permission-warning"
          title="Skips nearly all permission checks" detail={permissions.warning}
          action={settings && <Button asChild variant="outline" size="sm" className="flex-none"><Link to={settings}>Decide</Link></Button>}
        />
      )}
      {pending && <div className="small muted" data-testid="permission-pending">{pending}</div>}
    </div>
  )
}
