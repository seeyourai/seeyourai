import type { SessionScope } from '../../lib/access/scope-policy.ts'
import { levelInfo } from '../access-levels.ts'

/** "Full" with GitHub's name in grey beside it, and (optionally) the one-line meaning under it. */
export function LevelName({ level, about = false }: { level: SessionScope; about?: boolean }) {
  const i = levelInfo(level)
  return (
    <span data-level={level}>
      <strong>{i.label}</strong> <span className="text-faint">{i.github}</span>
      {about && <><br /><span className="muted tiny">{i.about}</span></>}
    </span>
  )
}
