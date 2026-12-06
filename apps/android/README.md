# See Your AI for Android

A small Android app that opens your own seeyourai dashboard full screen. It is a thin
shell: the dashboard you already run on your computer is the app's whole screen, and
nothing is hosted anywhere else.

Early: there is no store listing. You build the APK yourself, or download it from a dashboard
that offers one (**More**, **Get the Android app**), and the app then updates itself from there.

## What it does

- **Connect to your computer.** On first run it asks for your dashboard's address, for
  example `https://your-host:4301` (`host:4301` alone means https). It remembers it.
  There is no address built in.
- **Live talk is a real phone call.** When you start Live on the Talk page, the app
  places a call through Android's Telecom service (a "self-managed" call). Android then
  treats it like any call: the sound goes to the earpiece, a Bluetooth headset or the car,
  their hang-up button ends it, an incoming phone call can end it, the notification is a
  call notification on the lock screen, and it shows in the call log. Live keeps going with
  the screen off. The page and the app talk over `window.seeyourai` (capability `call` 4,
  see [docs/live-talk.md](../../docs/live-talk.md)); the bridge is offered to the address you
  connected to, and to no other page.
- **Speaker and mute in a call.** A Speaker button next to Mute on the Talk page, and Mute and
  Speaker actions in the call notification beside Hang up (a call notification has room for
  three). They are the same switch: muting from the notification mutes the page, and the other
  way round. Speaker off goes back to where the sound was (a Bluetooth headset stays the
  headset). Android 14 and up switch with `requestCallEndpointChange`, older versions with
  `setAudioRoute`. The sound starts where it always did (earpiece, or a connected headset).
- **Can't reach it?** It says so plainly, with Retry and Change server, instead of a web
  error page.
- **Long-press the icon** for Reload and Change server.
- **Updates itself from your dashboard.** When the dashboard has loaded (and when the page
  asks, `app.checkUpdate`), the app asks it for `/api/android/latest`. If that build's
  `versionCode` is higher than the installed one, it shows "Update available: <version>" with
  **Update** and **Later**. Update downloads `/api/android/apk` into the app's private storage,
  checks its size and SHA-256 against `latest.json`, checks that it is this app at that version,
  and hands it to Android's installer. It asks only the address you connected to, never another, with
  your sign-in, follows no redirect, and refuses anything over 200 MB.
  - The first time, Android asks you to let this app install apps ("Allow from this source"):
    the app opens that setting; come back and tap Update again. Android may also ask you to
    confirm the install.
  - Later updates usually install without a question (Android 12+); Android still asks when it
    decides to. The app closes when it is replaced; open it again.
  - Android installs an update only over a build signed with the same key (see Signing).

## Not there yet

- Scanning a QR code for the address: you type it.
- Changing server while the dashboard is open, other than from the icon's long-press menu.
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
launcher shortcuts).

A debug build also lets plain `http://localhost` through, for a test dashboard reached with
`adb reverse tcp:4300 tcp:4300`, and lets `chrome://inspect` look at the page. A release
build allows no plain http at all, so the dashboard needs HTTPS (`seeyourai tls setup`).

Give a test build a higher version with `-PappVersionCode=7 -PappVersionName=0.4.1`.

## Offer a build on your dashboard

Put the APK and a `latest.json` in the `android` folder of your seeyourai home (the folder the
dashboard reads its bots from, `~/.seeyourai` by default). `publish-local.sh` does it, reading
the version from the APK with `aapt2` from the SDK's build-tools (or give `versionCode
versionName` after the folder):

```bash
cd apps/android
./publish-local.sh androidApp/build/outputs/apk/debug/androidApp-debug.apk ~/.seeyourai/android
```

By hand it is:

```bash
mkdir -p ~/.seeyourai/android
cp androidApp/build/outputs/apk/debug/androidApp-debug.apk ~/.seeyourai/android/seeyourai-0.4.0.apk
shasum -a 256 ~/.seeyourai/android/seeyourai-0.4.0.apk     # the sha256
wc -c < ~/.seeyourai/android/seeyourai-0.4.0.apk           # the size
# ~/.seeyourai/android/latest.json:
# {"versionCode":6,"versionName":"0.4.0","sha256":"<sha256>","size":<size>,"file":"seeyourai-0.4.0.apk"}
```

No restart is needed. `GET /api/android/latest` then answers with that JSON and
`GET /api/android/apk` with the file, to a signed-in device only; **More** shows **Get the
Android app**. The dashboard checks the JSON's shape, that `file` is a plain file name in that
folder (not a path or a link) and that its size matches; anything wrong is an error, not a
download. Remove `latest.json` to stop offering it.

## Signing

Debug builds are signed with a **public test key**, `debug.keystore`, checked into this folder
on purpose (alias `androiddebugkey`, password `android`, Android's usual debug values). Every
debug build, from any machine, then has the same signature, so a newer one installs over an
older one: that is what lets the app update itself. Its certificate's SHA-256 is
`7f38e7b72575f6243f86cd8f5e63d2adec95109950ab31615b8283ff2f86375f`.

What that means: anyone can sign an APK with this key, so a debug build proves nothing about
who made it. It is fine for your own phone, updated from your own dashboard (which only a
signed-in device can reach, and whose file the app checks against the hash it was given). It
is not a key to hand an app out with.

`assembleRelease` gives an unsigned APK. To hand the app out, make your own key and signing
config and keep them out of git (`*.jks`, other `*.keystore` files and `keystore.properties` are
ignored here). Android will not update an app across keys: a phone with a debug build needs it
uninstalled before a build with your key goes on, and the other way round.

**Once, for a build signed with another key.** A phone that has a build signed with a different
key (for example one installed before this debug key was checked in, or one built with your own
debug key) cannot take an update from this one, and Android refuses the install. Uninstall the app
once, then install the new APK by hand. Uninstalling forgets the saved server address, so you type
it again; from then on the app updates itself.

The app id is `com.seeyourai.app`.
