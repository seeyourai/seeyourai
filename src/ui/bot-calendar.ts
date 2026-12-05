// One bot's part of the Schedule page (GET /api/calendar), for its page's Schedules tab: the same
// days, each with only that bot's firings, and only its always-on and not-done routines.
// Import-free (typed by shape, not by api.ts's Calendar), so the tests compile it.

interface Mine { bot: string }
interface CalendarShape { days: { events: Mine[] }[]; recurring: Mine[]; unfinished?: Mine[] }

export function calendarFor<C extends CalendarShape>(cal: C, bot: string): C {
  const own = <T extends Mine>(xs: T[]) => xs.filter(x => x.bot === bot)
  return {
    ...cal,
    days: cal.days.map(d => ({ ...d, events: own(d.events) })),
    recurring: own(cal.recurring),
    unfinished: cal.unfinished && own(cal.unfinished),
  }
}
