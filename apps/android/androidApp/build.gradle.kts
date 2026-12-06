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
        // -PappVersionCode / -PappVersionName override these for a test build (an update needs a higher versionCode).
        versionCode = (findProperty("appVersionCode") as String?)?.toInt() ?: 6
        versionName = (findProperty("appVersionName") as String?) ?: "0.4.0"
    }

    signingConfigs {
        // A PUBLIC test key, checked in on purpose (README "Signing"): every debug build, from any
        // machine, has the same signature, so a newer one installs over an older one as an update.
        // Its password is Android's well-known debug password. Never use it for a build you hand out.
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
