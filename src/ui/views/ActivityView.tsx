import { activityHref, activityViewOf, type ActivityViewId } from '../activity-view.ts'
import { navigate, usePathname } from '../hooks.ts'
import { ActivityFeed } from '../components/ActivityFeed.tsx'
import { PermissionLog } from '../components/PermissionPrompts.tsx'
import { SectionStack } from '../components/Section.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { JobsList } from '../components/JobsList.tsx'
import { RunsList } from '../components/RunsList.tsx'
import { TimelineView } from '../components/Timeline.tsx'

export function ActivityView({ bot, readOnly = false }: { bot?: string; readOnly?: boolean }) {
  const asked = activityViewOf(usePathname())
  // An agent on another computer: its jobs are on that computer's dashboard.
  const view = readOnly && asked === 'jobs' ? 'tasks' : asked
  return (
    <Tabs value={view} activationMode="manual" onValueChange={v => navigate(activityHref(v as ActivityViewId, bot))} className="gap-3">
      {!bot && <h1 className="page m-0">Activity</h1>}
      <TabsList aria-label="Activity" className="h-10 max-desk:h-11 pointer-coarse:h-11">
        <TabsTrigger value="tasks" className="px-4">Tasks</TabsTrigger>
        <TabsTrigger value="messages" className="px-4">Messages</TabsTrigger>
        {!readOnly && <TabsTrigger value="jobs" className="px-4">Jobs</TabsTrigger>}
      </TabsList>
      <TabsContent value="tasks" className="min-w-0 text-base">
        {view === 'tasks' && (bot && !readOnly
          ? <SectionStack key={bot}><RunsList filter={{ agent: bot }} hide="agent" testid="agent-runs" /><TimelineView bot={bot} /></SectionStack>
          : <TimelineView key={bot} bot={bot} />)}
      </TabsContent>
      <TabsContent value="messages" className="min-w-0 text-base">
        {view === 'messages' && (
          <SectionStack key={bot}>
            {bot && !readOnly && <PermissionLog bot={bot} />}
            <ActivityFeed bot={bot} />
          </SectionStack>
        )}
      </TabsContent>
      <TabsContent value="jobs" className="min-w-0 text-base">
        {view === 'jobs' && <JobsList key={bot} bot={bot} />}
      </TabsContent>
    </Tabs>
  )
}
