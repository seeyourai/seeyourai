package com.seeyourai.app

import android.content.Context

/**
 * The saved front doors in app preferences (no secrets: names, addresses, notes). `server_url`
 * keeps mirroring the current door's address, which is also what older builds wrote, so it is the
 * migration source (one saved server becomes a list of one) and what the notification code reads.
 */
class AndroidServerStore(context: Context) : ServerStore {
    private val app = context.applicationContext
    private val prefs = context.applicationContext.getSharedPreferences("seeyourai", Context.MODE_PRIVATE)

    override fun load(): FrontDoorList = loadDoors(prefs.getString(KEY_DOORS, null), prefs.getString(KEY, null))

    override fun save(list: FrontDoorList) {
        // Notifications already on (an older build) belong to the door they were on: pin it before the current one moves.
        if (prefs.getString(NOTIFY_KEY, null) == null && NotifyPrefs(app).enabled)
            prefs.getString(KEY, null)?.let { prefs.edit().putString(NOTIFY_KEY, it).apply() }
        val e = prefs.edit().putString(KEY_DOORS, encodeDoors(list))
        list.current?.let { e.putString(KEY, it.url) } ?: e.remove(KEY)
        e.apply()
        // Message notifications follow the computer they were turned on for; when that door is gone, they stop.
        val notifyOrigin = prefs.getString(NOTIFY_KEY, null)?.let(::originOf)
        if (notifyOrigin != null && list.doors.none { originOf(it.url) == notifyOrigin } && NotifyPrefs(app).enabled) NotifyHub.disable(app)
    }

    private companion object { const val KEY = "server_url"; const val KEY_DOORS = "front_doors"; const val NOTIFY_KEY = "notify_server" }
}
