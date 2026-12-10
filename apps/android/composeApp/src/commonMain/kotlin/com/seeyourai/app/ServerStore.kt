package com.seeyourai.app

/** Persists the saved front doors (FrontDoors.kt). Android: SharedPreferences. iOS (later): NSUserDefaults. */
interface ServerStore {
    /** The saved list; an older install's single saved server comes back as a list of one. */
    fun load(): FrontDoorList
    fun save(list: FrontDoorList)
}
