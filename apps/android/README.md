# See Your AI for Android

A small Android app that opens your own seeyourai dashboard full screen. It is a thin
shell: the dashboard you already run on your computer is the app's whole screen, and
nothing is hosted anywhere else.

Early: a source build only. There is no store listing and no published APK yet.

## What it does

- **Connect to your computer.** On first run it asks for your dashboard's address, for
  example `https://your-host:4301` (`host:4301` alone means https). It remembers it.
  There is no address built in.
- **Live talk is a real phone call.** When you start Live on the Talk page, the app
  places a call through Android's Telecom service (a "self-managed" call). Android then
  treats it like any call: the sound goes to the earpiece, a Bluetooth headset or the car,
  their hang-up button ends it, an incoming phone call can end it, the notification is a
  call notification on the lock screen, and it shows in the call log. Live keeps going with
  the screen off. The page and the app talk over `window.seeyourai` (capability `call` 2,
  see [docs/live-talk.md](../../docs/live-talk.md)); the bridge is offered to the address you
  connected to, and to no other page.
- **Can't reach it?** It says so plainly, with Retry and Change server, instead of a web
  error page.
- **Long-press the icon** for Reload and Change server.
- **Self-update, an experiment.** The code can download a newer build of itself and install
  it over the top (Android's PackageInstaller). Nothing in the app starts it yet: only a
  debug build can be told to, from a computer over `adb` (see `DebugUpdateReceiver.kt`).
  It checks no version or checksum yet.

## Not there yet

- Scanning a QR code for the address: you type it.
- Changing server while the dashboard is open, other than from the icon's long-press menu.
- A speaker button in a call, and mute shared with the call (capability `call` 3).
- iOS. The shared code (`composeApp`) is Kotlin Multiplatform so an iOS app can follow;
  today only the Android target exists.

## Build it

You need:

- JDK 17 or newer (the Gradle wrapper runs on it; the code targets Java 17).
- The Android SDK with platform 37 (`compileSdk` 37; it targets 36 and runs on Android 10,
  API 29, and up). Android Studio installs both. Tell Gradle where the SDK is with
  `ANDROID_HOME`, or a `local.properties` file holding `sdk.dir=/path/to/sdk` (it is
  ignored by git).

Versions live in [gradle/libs.versions.toml](gradle/libs.versions.toml) (Android Gradle
Plugin, Kotlin, Compose Multiplatform). The wrapper fetches its Gradle version itself.

```bash
cd apps/android
./gradlew :androidApp:assembleDebug          # the APK: androidApp/build/outputs/apk/debug/
./gradlew :composeApp:testAndroidHostTest    # the shared code's tests, on your computer
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
```

The layout: `composeApp/` is the shared code (screens, the `window.seeyourai` bridge, the
call logic and its tests); `androidApp/` is the Android app around it (manifest, icon,
launcher shortcuts, the updater).

A debug build also lets plain `http://localhost` through, for a test dashboard reached with
`adb reverse tcp:4300 tcp:4300`, and lets `chrome://inspect` look at the page. A release
build allows no plain http at all, so the dashboard needs HTTPS (`seeyourai tls setup`).

## Release builds and signing

There is no release signing in this project. `assembleDebug` signs with your own Android
debug key; `assembleRelease` gives an unsigned APK. To make your own release build, add your
own signing config and keep the key and its passwords out of git (`*.jks`, `*.keystore` and
`keystore.properties` are ignored here). An update installs only over a build signed with
the same key.

The app id is `com.seeyourai.app`.
