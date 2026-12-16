// Thin Android application shell around :composeApp.
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

// The app's name and launcher icon come from a brand pack (brand/README.md) at build time:
//   ./gradlew :androidApp:assembleDebug -PbrandDir=/absolute/path/to/pack
// The default is the repo's brand/seeyourai. The pack's brand.json gives the name and the two accent
// colours (the launcher background); android/ic_launcher_foreground.xml in the pack replaces the
// foreground, else brand-default/ic_launcher_foreground.xml is used. The applicationId never changes.
val brandDir: File = (findProperty("brandDir") as String?)?.takeIf { it.isNotBlank() }?.let { File(it) }
    ?: rootProject.file("../../brand/seeyourai")

abstract class GenerateBrandRes : DefaultTask() {
    @get:InputFile abstract val brandJson: RegularFileProperty
    @get:InputFile abstract val defaultForeground: RegularFileProperty
    @get:Optional @get:InputFile abstract val packForeground: RegularFileProperty
    @get:OutputDirectory abstract val outDir: DirectoryProperty

    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        .replace("'", "\\'").replace("\"", "\\\"").replace("@", "\\@").replace("?", "\\?")

    private fun hex(v: Any?, fallback: String): String {
        val s = (v as? String)?.trim() ?: return fallback
        return if (Regex("^#[0-9a-fA-F]{6}$").matches(s)) "#FF" + s.substring(1).uppercase() else fallback
    }

    @TaskAction
    fun generate() {
        @Suppress("UNCHECKED_CAST")
        val json = groovy.json.JsonSlurper().parse(brandJson.get().asFile) as Map<String, Any?>
        val name = (json["name"] as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: "See Your AI"
        @Suppress("UNCHECKED_CAST")
        val accent = json["accent"] as? Map<String, Any?> ?: emptyMap()
        val from = hex(accent["from"], "#FFF97316")
        val to = hex(accent["to"], "#FFEC4899")
        val res = outDir.get().asFile
        res.deleteRecursively()
        File(res, "values").mkdirs()
        File(res, "drawable").mkdirs()
        File(res, "values/brand.xml").writeText("<resources>\n    <string name=\"app_name\">${esc(name)}</string>\n</resources>\n")
        File(res, "drawable/ic_launcher_background.xml").writeText("""<?xml version="1.0" encoding="utf-8"?>
<!-- The brand pack's gradient tile, full bleed (the launcher masks it). -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient
                android:type="linear"
                android:startX="0"
                android:startY="0"
                android:endX="108"
                android:endY="108">
                <item android:offset="0" android:color="$from" />
                <item android:offset="1" android:color="$to" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
""")
        val fg = if (packForeground.isPresent) packForeground.get().asFile else defaultForeground.get().asFile
        fg.copyTo(File(res, "drawable/ic_launcher_foreground.xml"), overwrite = true)
    }
}

val generateBrandRes = tasks.register<GenerateBrandRes>("generateBrandRes") {
    brandJson.set(File(brandDir, "brand.json"))
    defaultForeground.set(layout.projectDirectory.file("brand-default/ic_launcher_foreground.xml"))
    File(brandDir, "android/ic_launcher_foreground.xml").takeIf { it.isFile }?.let { packForeground.set(it) }
    outDir.set(layout.buildDirectory.dir("generated/brand/res"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.res?.addGeneratedSourceDirectory(generateBrandRes, GenerateBrandRes::outDir)
    }
}

android {
    namespace = "com.seeyourai.app"
    compileSdk {
            version = release(libs.versions.android.compileSdk.get().toInt()) { minorApiLevel = 2 }
        }

    defaultConfig {
        applicationId = "com.seeyourai.app"
        minSdk = libs.versions.android.minSdk.get().toInt()
        targetSdk = libs.versions.android.targetSdk.get().toInt()
        // A release build gets -PappVersionName/-PappVersionCode from the tag (scripts/android-version.ts:
        // 2026.12.17 -> 26121799). The small defaults below are for local builds, so one can never
        // outrank a release; give a test build a higher versionCode by hand (an update needs one).
        versionCode = (findProperty("appVersionCode") as String?)?.toInt() ?: 8
        versionName = (findProperty("appVersionName") as String?) ?: "0.5.0"
    }

    signingConfigs {
        // A PUBLIC test key, checked in on purpose (README "Signing"): every debug build, from any
        // machine, has the same signature, so a newer one installs over an older one as an update.
        // Its password is Android's well-known debug password. The release build below is signed with
        // it too, on purpose (README "Signing"); a build handed out any other way wants its own key.
        getByName("debug") {
            storeFile = rootProject.file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        getByName("debug") {
            signingConfig = signingConfigs.getByName("debug")
        }
        // What a release ships (README "Build it"): R8 (full mode, AGP's default) shrinks, optimizes and
        // renames the code and drops unused resources: about 2 MB instead of the debug build's 33 MB.
        // Signed with the same public debug key, so it installs over a debug build as an update and the
        // other way round. Not debuggable: no chrome://inspect, and no plain http to localhost
        // (src/debug only). The map from renamed names back to the real ones is
        // build/outputs/mapping/release/mapping.txt.
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(project(":composeApp"))
    implementation(libs.androidx.activity.compose)
    // MainActivity is a FragmentActivity (the fingerprint prompt needs one).
    implementation(libs.androidx.fragment)
    implementation(libs.compose.runtime)
    implementation(libs.compose.ui)
}
