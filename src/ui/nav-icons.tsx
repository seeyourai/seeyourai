// The navigation's icons: one Lucide icon per row of the sidebar and the phone's menu (nav.ts names them,
// so that file stays import-free for the tests).

import {
  BellIcon, BellRingIcon, BotIcon, BrainIcon, CalendarClockIcon, ChartColumnIcon, FileTextIcon, HistoryIcon, HouseIcon, KeyRoundIcon,
  LinkIcon, MonitorIcon, SettingsIcon, ShieldAlertIcon, SquareKanbanIcon, SquareTerminalIcon, SunMoonIcon, UserRoundIcon, WrenchIcon,
  type LucideIcon,
} from 'lucide-react'
import type { NavIcon as NavIconName } from '../lib/core/nav.ts'

const ICONS: Record<NavIconName, LucideIcon> = {
  home: HouseIcon,
  unread: BellIcon,
  activity: HistoryIcon,
  reports: FileTextIcon,
  brain: BrainIcon,
  schedules: CalendarClockIcon,
  notifications: BellRingIcon,
  boards: SquareKanbanIcon,
  machines: MonitorIcon,
  usage: ChartColumnIcon,
  access: KeyRoundIcon,
  'about-you': UserRoundIcon,
  'agent-settings': BotIcon,
  links: LinkIcon,
  terminal: SquareTerminalIcon,
  appearance: SunMoonIcon,
  exposure: ShieldAlertIcon,
  setup: WrenchIcon,
  settings: SettingsIcon,
}

/** A row's icon, drawn at the size of the text around it (a class may change it). */
export function NavIcon({ name, className = 'size-4' }: { name: NavIconName; className?: string }) {
  const Icon = ICONS[name]
  return <Icon aria-hidden className={className} data-icon={name} />
}
