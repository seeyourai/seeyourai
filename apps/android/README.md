# See Your AI for Android

A small Android app that opens your own seeyourai dashboard full screen. It is a thin
shell: the dashboard you already run on your computer is the app's whole screen, and
nothing is hosted anywhere else.

Early: there is no store listing. Every seeyourai release carries the app,
`seeyourai-android.apk` on the [release page](https://github.com/seeyourai/seeyourai/releases),
and a computer with the release binary offers it on its dashboard (**Notifications**, **Get the Android
app**). Install it from either; the app then updates itself from the dashboard. Or build it
yourself.

## Open in app

A dashboard link opened from another app lands in the browser: Android cannot let this app claim
web links, because every person's dashboard has its own address. So the app registers a link of
its own, `seeyourai://open?url=<url-encoded dashboard page>` (intent filter for scheme `seeyourai`,
host `open`; `OpenLink.kt`, `OpenLinkHub.kt`, `MainActivity.kt`), and the dashboard's page offers
it in an Android phone browser as an **Open in app** bar (the page's side is `src/ui/open-in-app.ts`).

The app treats the link as untrusted input. The address inside must pass the same rule as a tap in
the page (`linkTarget`): same scheme, host and port as the dashboard the app is connected to. Then
it loads that page, whether the app was closed (the page is loaded instead of the usual first
page) or already open (the web view moves to it, unless a call is on). Anything else, another
site, a look-alike host, an address with a login in it, `javascript:`, `intent:` or `file:`, a missing or
garbled address, one too long, or no dashboard connected yet, is ignored and the app opens on
its usual page. It never opens an outside address from this link and never hands one to another app.

## Computers (front doors)

The app keeps a list of saved front doors: your own computer, another install, a website. Tap one
to switch; add, rename, reorder or remove them (`FrontDoors.kt`, `App.kt`). Open the list from the
launcher shortcut (long-press the icon, **Computers**), from the "can't reach" screen, or from a
page with `window.seeyourai.call('app.computers')` (capability `computers`).

- Addresses are https by default. http is accepted only for private addresses (home network,
  tailnet, `localhost`, `.local`) and is marked **Not encrypted**. `javascript:`, `file:`, `intent:`
  and every other scheme, and addresses with a login in them, are refused.
- The list lives in app preferences and holds no secrets (a name, an address, a note). An older
  install's single saved server becomes a list of one.
- Sign-ins stay per host: Android's web view keeps cookies per host and gives a single app only one
  shared cookie store (`setDataDirectorySuffix` is per process), so two doors on the same host share a
  sign-in, while doors on different hosts never do.
- Switching doors while a call is on asks first ("End the call and switch to <name>?"), also for a notification tap or link that would switch.
- Message notifications stay on the door they were turned on for, and a tap on one opens that chat on
  its own door. A `seeyourai://open` link opens on the saved door its page belongs to.

## Where builds come from

- **A release.** Pushing a release tag builds the release APK on GitHub's Linux runner
  (`.github/workflows/release.yml`, job `android`): the host tests first, then
  `:androidApp:assembleRelease`, shrunk by R8 (about 2 MB; the debug build is about 33 MB) and
  signed with this folder's public `debug.keystore` (see Signing). The job checks the APK's
  signing certificate against that key, its version against the tag and that it is not
  debuggable, and attaches it as `seeyourai-android.apk` with its line in the release's
  `SHA256SUMS`, plus R8's map as `seeyourai-android-mapping.txt`. If the app build fails, the
  binaries are released anyway, without the app.
- **Your computer fetches it.** A binary install's `seeyourai update` downloads the APK of the
  release it installs (from GitHub, or the folder `SEEYOURAI_RELEASE_URL` names), checks it
  against `SHA256SUMS` and offers it from `<seeyourai home>/android/`. The installer does the
  same on a first install; `seeyourai update --app` fetches it for the release installed now.
  It never replaces an offered build with a higher versionCode, except after you deliberately
  downgrade seeyourai. A checkout fetches nothing: you build and offer the app yourself.
- **Your own build**, offered with `publish-local.sh` (below).

## Versions

A release's app has versionName = the release (`2026.12.17`; a beta keeps its suffix,
`2026.12.18-beta.2`) and a versionCode that grows with every release:
`(YYYY-2000)*1_000_000 + M*10_000 + N*100 + (K for beta.K, else 99)`, so 2026.12.17 is
26121799 and 2026.12.18-beta.2 is 26121802 (`src/lib/core/android-version.ts`, the one place
it is computed). `bun scripts/android-version.ts 2026.12.17` prints the Gradle properties for
it, which is what the release build passes:

```bash
./gradlew :androidApp:assembleRelease $(bun ../../scripts/android-version.ts 2026.12.17)
```

A build without them gets the Gradle file's defaults (versionCode 8, versionName 0.5.0), far
below every release, so a local build can never outrank one: the phone takes the next release
as an update.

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
  see [docs/talk-sdk.md](../../docs/talk-sdk.md#the-android-app-call-bridge)); the bridge is offered to the address you
  connected to, and to no other page.
- **Speaker and mute in a call.** A Speaker button next to Mute on the Talk page, and Mute and
  Speaker actions in the call notification beside Hang up (a call notification has room for
  three). They are the same switch: muting from the notification mutes the page, and the other
  way round. Speaker off goes back to where the sound was (a Bluetooth headset stays the
  headset). Android 14 and up switch with `requestCallEndpointChange`, older versions with
  `setAudioRoute`. A call always starts on the earpiece (or a connected headset), even when the last one ended on the
  speaker: if Android opens it on the speaker the app moves it before the page hears of it. The
  page's `call.speaker` is answered once Android has moved the sound (at most 1.5 s), with where it
  really is.
  The notification's buttons are a third of its width each, so their words stay short and
  fixed (Mute or Unmute, Speaker); the state is in the line under the agent's name ("On speaker",
  "Muted", "On speaker · muted", "On Bluetooth", else "In call") and in the icons (a speaker with
  or without sound waves, a microphone crossed out or not). The words are `callNotice` in
  `CallNotice.kt`, covered by host tests.
- **Links open where they belong.** A tap on a link to another site (in a chat, say) opens in
  your phone's browser; mail, phone, map and text links open in their apps; the dashboard's own
  pages stay in the app. `target="_blank"` links get the same answer (the app supports new windows
  and routes them through the same rule). `intent:`, `file:`, `content:`, `javascript:` and `data:`
  links from a page are never opened. The rule is `linkTarget` in `LinkPolicy.kt`, covered by host
  tests. Redirects (a sign-in bounce) and sub-frames are left alone.
- **Can't reach it?** It says so plainly, with Retry and Change server, instead of a web
  error page.
- **Long-press the icon** for Reload and Change server.
- **Updates itself from your dashboard.** When the dashboard has loaded (and when the page
  asks, `app.checkUpdate`), the app asks it for `/api/android/latest`. If that build's
  `versionCode` is higher than the installed one, it shows "Update available: <version>" with
  **Update** and **Later**. After **Later** (or closing the question) it does not ask by itself for
  24 hours on that dashboard, not even for a newer build, also after a reload or a restart. The
  page still hears the update is on offer, and its **Update** works at once. A failed or half-done
  install is not a Later by itself (nor is **Close** on "Installing…"). Update downloads
  `/api/android/apk` into the app's private storage,
  checks its size and SHA-256 against `latest.json`, checks that it is this app at that version,
  and hands it to Android's installer. It asks only the address you connected to, never another, with
  your sign-in, follows no redirect, and refuses anything over 200 MB.
  - The first time, Android asks you to let this app install apps ("Allow from this source"):
    the app opens that setting; come back and tap Update again. Android may also ask you to
    confirm the install.
  - Later updates usually install without a question (Android 12+); Android still asks when it
    decides to. The app closes when it is replaced; open it again.
  - Android installs an update only over a build signed with the same key (see Signing).
  - **The page can start it too.** The bridge's `capabilities.update` is 2: the page may send
    `app.install {}`, which runs exactly what the prompt's **Update** does for the build on offer
    (download, checks, Android's installer) and shows the same dialog, even after **Later**. It
    answers `{started: true, versionName, versionCode}` once started, or fails with `no-update`
    (nothing newer on offer), `busy` (an update is already downloading) or `unsupported`. A page
    seeing `update` 1 (an older app) has only `app.checkUpdate` and the `app.update` event; it must
    not send `app.install`. The messages are listed at the top of `composeApp/.../Bridge.kt`.

- **Message notifications: an agent writes, your phone shows it** (0.5.0, capability `notify` 2).
  Off until you turn it on: Home offers "Get notified when an agent writes" (**Turn on**, × to hide
  the offer) and More always has the switch. Android asks for the notification permission at
  that moment, not at first launch.
  - **What you get.** A notification like a text from a friend: one conversation per agent (its
    initials in its colour, since agents have no 2D picture), its last few messages, grouped when
    several agents write, each agent on its own channel (sound and a peek; see below). A picture says "Sent a
    picture" (with its caption); a file, "Sent a file". Tap opens the chat the message is from. A clone's
    messages are a conversation of their own, titled "Helper: Plan the trip", and a tap opens the clone's chat. **Reply**
    sends from the notification through the chat's own send, and the conversation shows your
    line (or that it did not go). **Mark as read** clears it. Opening the chat clears it
    too, and while it is on screen nothing is notified for it. What you read on another device goes from the
    phone as well, and **Mark as read** counts on all of them. Only messages in the
    web chat (the thread Talk and the agent's Chat show) and only from this computer's agents;
    never your own lines, never the app talk API's thread.
  - **Channels, priority, watch.** One notification channel per agent (named after it, in the
    channel group **Agents**), an "(urgent)" channel per agent for messages it marks `urgent` (let it
    through Do Not Disturb in Android's settings), and a shared **Quiet messages** channel for
    `low` (no sound; also the group summary's). The pure rules are `channelFor` / `planFor` in
    `Notify.kt` (host-tested). Muting an agent, or "urgent only", is the dashboard's `notify-settings.json`
    applied by the feed, so the app needs nothing. For a Wear OS watch: Android bridges a phone's
    notifications unless they are local-only, so these are not (`planFor(...).localOnly = false`),
    carry a bridge tag per chat (one per chat on the watch, not duplicates) and a dismissal id (dismissed
    on one, dismissed on both), use a short content line (`watchText`), and the tap is "Open on
    phone" (`setContentIntentAvailableOffline(false)`). The "Connected" line is local-only
    (`CONNECTION_PLAN`). Not tested on a watch. An old feed (no `priority`) means normal.
  - **How.** The app keeps one quiet connection to the address you connected to: a long poll of
    `GET /api/notify/feed` (`src/notifications/notify-routes.ts`) with your web view's sign-in
    cookie, which it copies when a page loads (so the service needs no web view). A foreground
    service (`MessageService`, type `remoteMessaging`) holds it, with a silent "Connected to
    <computer>" line on its own **Connection** channel: turn that channel off in Android's
    settings to hide the line; messages still come. One connection, no wake lock while it waits,
    after a failure 2 s doubling to 5 minutes, and a new network tries again at once. An empty
    answer is never followed by another ask within 30 s, and with no usable network (none, or
    blocked by Doze) it waits for Android to say the network is back instead of retrying. The
    dashboard page itself is paused while the app is off screen (unless a call is on), so this
    connection is the app's only traffic in the background. It keeps
    running when the app is swiped away, comes back after a restart or an app update only if it
    is on, and stops when you turn it off, change server, or are signed out (then one quiet note
    says to sign in again; the next page load starts it by itself).
  - **What leaves your network: nothing.** No push service, no Google, no relay: the phone asks
    your own computer, over the same address and sign-in the dashboard uses. (A content-free
    wake-up push could be added later; the "fetch what is new and notify" step is already
    separate from what starts it.)
  - **The honest limit.** Android's Doze and battery savers (and some phone makers' own, more
    aggressive ones) can hold the connection back while the phone sits idle, so a message may
    arrive minutes late, or when you next pick the phone up. More offers **Allow** (Android's
    battery setting for the app) to let it run unrestricted; that is your choice, not needed
    to use it. A VPN that drops (a tailnet on mobile data, say) delays it the same way until the
    VPN is back.

## Not there yet

- Message notifications for an agent on another computer: connect the app to that computer.
- A picture's thumbnail in its notification (it says "Sent a picture").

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
./gradlew :androidApp:assembleRelease        # what a release ships: androidApp/build/outputs/apk/release/
./gradlew :androidApp:assembleDebug          # for development: androidApp/build/outputs/apk/debug/
./gradlew :composeApp:testAndroidHostTest    # the shared code's tests, on your computer
adb install -r androidApp/build/outputs/apk/release/androidApp-release.apk
```

Both are signed with the same key (see Signing), so either installs over the other. The release
build runs R8 (`androidApp/proguard-rules.pro`): it drops unused code and resources and renames
what is left, about 2 MB instead of 33 MB. `androidApp/build/outputs/mapping/release/mapping.txt`
maps the renamed names back, for reading a stack trace (`retrace` in the SDK's cmdline-tools).
Code reached only by name (an `@JavascriptInterface` object, reflection) needs a keep rule there;
the manifest's components are kept by themselves.

The layout: `composeApp/` is the shared code (screens, the `window.seeyourai` bridge, the
call logic and its tests); `androidApp/` is the Android app around it (manifest, icon,
launcher shortcuts).

A debug build also lets plain `http://localhost` through, for a test dashboard reached with
`adb reverse tcp:4300 tcp:4300`, and lets `chrome://inspect` look at the page. A release
build (what a release ships) does neither: it allows no plain http at all, so the dashboard
needs HTTPS (`seeyourai tls setup`).

Give a test build another version with `-PappVersionCode=8 -PappVersionName=0.5.0`. For the
phone to take it as an update its versionCode must be higher than the installed app's, which
after a release is that release's (26121799 for 2026.12.17).

## Offer your own build on your dashboard

A binary install offers each release's app by itself (above). `publish-local.sh` is for a
build of your own: it replaces what is on offer. Two things follow. The app offers an update
only when the build's versionCode is higher than the installed one, so a build of your own
needs a higher versionCode than the release app on the phone. And the next `seeyourai update`
replaces your build with the release's app unless yours has the higher versionCode.

Put the APK and a `latest.json` in the `android` folder of your seeyourai home (the folder the
dashboard reads its agents from, `~/.seeyourai` by default). `publish-local.sh` does it, reading
the version from the APK with `aapt2` from the SDK's build-tools (or give `versionCode
versionName` after the folder):

```bash
cd apps/android
./publish-local.sh androidApp/build/outputs/apk/release/androidApp-release.apk ~/.seeyourai/android
```

By hand it is:

```bash
mkdir -p ~/.seeyourai/android
cp androidApp/build/outputs/apk/release/androidApp-release.apk ~/.seeyourai/android/seeyourai-0.5.0.apk
shasum -a 256 ~/.seeyourai/android/seeyourai-0.5.0.apk     # the sha256
wc -c < ~/.seeyourai/android/seeyourai-0.5.0.apk           # the size
# ~/.seeyourai/android/latest.json:
# {"versionCode":8,"versionName":"0.5.0","sha256":"<sha256>","size":<size>,"file":"seeyourai-0.5.0.apk"}
```

No restart is needed. `GET /api/android/latest` then answers with that JSON and
`GET /api/android/apk` with the file, to a signed-in device only; **Notifications** shows **Get the
Android app**. The dashboard checks the JSON's shape, that `file` is a plain file name in that
folder (not a path or a link) and that its size matches; anything wrong is an error, not a
download. Remove `latest.json` to stop offering it.

## Signing

Debug builds, and the release build, are signed with a **public test key**, `debug.keystore`,
checked into this folder on purpose (alias `androiddebugkey`, password `android`, Android's usual
debug values). Every build, from any machine, then has the same signature, so a newer one installs over an
older one: that is what lets the app update itself. Its certificate's SHA-256 is
`7f38e7b72575f6243f86cd8f5e63d2adec95109950ab31615b8283ff2f86375f`.

What that means: anyone can sign an APK with this key, so a build signed with it proves nothing about
who made it. It is fine for your own phone, updated from your own dashboard (which only a
signed-in device can reach, and whose file the app checks against the hash it was given). It
is not a key to hand an app out with.

The release's `seeyourai-android.apk` is the shrunk release build signed with this same key, on
purpose: one key for every build means a phone moves between your own builds (debug or release)
and the releases' as plain updates. The signature
says nothing about who built it; the release's `SHA256SUMS` (which `seeyourai update` checks)
is what ties the file to the release.

To hand the app out, make your own key, point the `release` build type's `signingConfig` at it
and keep both out of git (`*.jks`, other `*.keystore` files and `keystore.properties` are
ignored here). Android will not update an app across keys: a phone with a debug build needs it
uninstalled before a build with your key goes on, and the other way round.

**Once, for a build signed with another key.** A phone that has a build signed with a different
key (for example one installed before this debug key was checked in, or one built with your own
debug key) cannot take an update from this one, and Android refuses the install. Uninstall the app
once, then install the new APK by hand. Uninstalling forgets the saved server address, so you type
it again; from then on the app updates itself.

The app id is `com.seeyourai.app`.
