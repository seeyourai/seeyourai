// Thin Android application shell around :composeApp.
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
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
        versionCode = (findProperty("appVersionCode") as String?)?.toInt() ?: 7
        versionName = (findProperty("appVersionName") as String?) ?: "0.4.1"
    }

    signingConfigs {
        // A PUBLIC test key, checked in on purpose (README "Signing"): every debug build, from any
        // machine, has the same signature, so a newer one installs over an older one as an update.
        // Its password is Android's well-known debug password. The release's debug APK is signed with
        // it on purpose (README "Signing"); a build handed out any other way wants its own key.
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
    implementation(libs.compose.runtime)
    implementation(libs.compose.ui)
}
