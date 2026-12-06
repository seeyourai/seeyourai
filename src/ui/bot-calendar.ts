// A part of the Schedule page (GET /api/calendar): the same days, each with only the firings that
// pass a test, and only the always-on and not-done routines that pass it. A bot's page's Schedules
// tab keeps one bot's; the Schedules page's filter keeps a bot's, or the names that hold some words.
// Import-free (typed by shape, not by api.ts's Calendar), so the tests compile it.

interface Mine { bot: string; schedule?: string }
interface CalendarShape { days: { events: Mine[] }[]; recurring: Mine[]; unfinished?: Mine[] }

/** The calendar with only the routines `keep` says yes to. */
export function calendarWhere<C extends CalendarShape>(cal: C, keep: (x: Mine) => boolean): C {
  const own = <T extends Mine>(xs: T[]) => xs.filter(keep)
  return {
    ...cal,
    days: cal.days.map(d => ({ ...d, events: own(d.events) })),
    recurring: own(cal.recurring),
    unfinished: cal.unfinished && own(cal.unfinished),
  }
}

export const calendarFor = <C extends CalendarShape>(cal: C, bot: string): C => calendarWhere(cal, x => x.bot === bot)
