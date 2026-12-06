package com.seeyourai.app

import android.content.Context

class AndroidServerStore(context: Context) : ServerStore {
    private val prefs = context.applicationContext.getSharedPreferences("seeyourai", Context.MODE_PRIVATE)
    override fun load(): String? = prefs.getString(KEY, null)
    override fun save(url: String) { prefs.edit().putString(KEY, url).apply() }
    override fun clear() { prefs.edit().remove(KEY).apply() }
    private companion object { const val KEY = "server_url" }
}
