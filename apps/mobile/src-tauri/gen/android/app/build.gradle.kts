import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// The release key: ANDROID_KEYSTORE_FILE (a path), ANDROID_KEYSTORE_PASSWORD,
// ANDROID_KEY_ALIAS and ANDROID_KEY_PASSWORD, from the environment
// (build-android.yml), else from the gitignored gen/android/keystore.properties.
// Without the first, a release build comes out unsigned.
val keystoreProperties = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}
fun signingValue(name: String): String? =
    listOf(System.getenv(name), keystoreProperties.getProperty(name))
        .firstOrNull { !it.isNullOrEmpty() }
fun requiredSigningValue(name: String): String =
    signingValue(name) ?: throw GradleException("ANDROID_KEYSTORE_FILE is set, but $name isn't")

android {
    compileSdk = 37
    // The one Tauri builds with. Gradle strips nothing without an NDK, and
    // wants its version next to its path.
    System.getenv("NDK_HOME")?.let { ndk ->
        val properties = Properties().apply {
            file("$ndk/source.properties").inputStream().use { load(it) }
        }
        ndkPath = ndk
        ndkVersion = properties.getProperty("Pkg.Revision")
    }
    namespace = "dev.patheticgeek.aileash"
    defaultConfig {
        applicationId = "dev.patheticgeek.aileash"
        minSdk = 27
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    signingConfigs {
        signingValue("ANDROID_KEYSTORE_FILE")?.let { keystore ->
            create("release") {
                storeFile = file(keystore)
                storePassword = requiredSigningValue("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = requiredSigningValue("ANDROID_KEY_ALIAS")
                keyPassword = requiredSigningValue("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            isDebuggable = true
            isJniDebuggable = true
            // The Rust library goes in stripped (11 MB, not 170): the desktop's
            // dev profile, which it's built with, has full debug info. The one
            // in the repo's target/ keeps its symbols, for ndk-stack.
            isMinifyEnabled = false
        }
        getByName("release") {
            signingConfig = signingConfigs.findByName("release")
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
