package com.seeyourai.app

/** How long the dashboard's first page may take to show before the app says it is slow. */
const val FIRST_PAGE_DEADLINE_MS = 15_000L

/**
 * Whether the first page load has run out of time: it was started at [startedAtMs], and neither
 * showed a page nor failed by [nowMs]. A dashboard that accepts the connection and never answers
 * raises no error of its own, so without this the screen stays black. Time is passed in.
 */
fun firstPageTimedOut(startedAtMs: Long, nowMs: Long, shown: Boolean, failed: Boolean, limitMs: Long = FIRST_PAGE_DEADLINE_MS): Boolean =
    !shown && !failed && nowMs - startedAtMs >= limitMs

/** The error text the "can't reach" screen shows for a first page that never came. */
const val FIRST_PAGE_TIMEOUT_MESSAGE = "it is taking too long to answer"
