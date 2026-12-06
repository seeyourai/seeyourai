package com.seeyourai.app

/** Persists the dashboard URL. Android: SharedPreferences. iOS (later): NSUserDefaults. */
interface ServerStore {
    fun load(): String?
    fun save(url: String)
    fun clear()
}
