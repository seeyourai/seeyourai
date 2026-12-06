# R8 rules for the release build (build.gradle.kts, buildTypes.release).
#
# Nothing else needs keeping by hand today:
# - The manifest's activity, receiver (AppUpdater$Result) and services (CallService, the Telecom
#   CallConnectionService) are kept by the rules AAPT writes from the manifest.
# - The page bridge is WebViewCompat.addWebMessageListener with a Kotlin lambda, called through its
#   interface, not an @JavascriptInterface object reached by name. If one is ever added, keep it:
#     -keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
# - No reflection, no kotlinx.serialization (the bridge's messages are org.json, part of Android).
# - Compose and the AndroidX libraries carry their own consumer rules.

# Readable stack traces: keep line numbers; build/outputs/mapping/release/mapping.txt maps the
# renamed classes and methods back (`retrace` from the Android SDK's cmdline-tools).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
