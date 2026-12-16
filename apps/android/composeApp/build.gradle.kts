// Shared UI + logic. Android target today; add iosArm64()/iosSimulatorArm64()
// and an iosMain source set later (WebView actual = WKWebView).
plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.android.kmp.library)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.compose.compiler)
}

kotlin {
    android {
        namespace = "com.seeyourai.shared"
        compileSdk {
            version = release(libs.versions.android.compileSdk.get().toInt()) { minorApiLevel = 2 }
        }
        minSdk = libs.versions.android.minSdk.get().toInt()
        // commonTest runs on the host JVM: ./gradlew :composeApp:testAndroidHostTest
        withHostTest { }
        // The call notification's own icons (res/drawable: speaker on/off, microphone on/off).
        androidResources { enable = true }
    }

    sourceSets {
        commonTest.dependencies {
            implementation(kotlin("test"))
        }
        commonMain.dependencies {
            implementation(libs.compose.runtime)
            implementation(libs.compose.foundation)
            implementation(libs.compose.ui)
            implementation(libs.compose.material3)
        }
        androidMain.dependencies {
            implementation(libs.androidx.activity.compose)
            implementation(libs.androidx.webkit)
            implementation(libs.androidx.core)
            // The fingerprint for "Confirm it's you" (DeviceKey.kt): BiometricPrompt over a Keystore key.
            implementation(libs.androidx.biometric)
            implementation(libs.androidx.fragment)
        }
    }
}
