plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.ajay.grabbit"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.ajay.grabbit"
        minSdk = 29 // MediaStore Downloads, no storage permission needed
        targetSdk = 35
        // Releases pass the tag (v1.2.3); Android only installs over a lower versionCode.
        val version = System.getenv("VERSION")?.removePrefix("v") ?: "0.0.1"
        val (major, minor, patch) = version.split(".").map { it.toInt() }
        versionCode = major * 10000 + minor * 100 + patch
        versionName = version
        ndk { abiFilters += "arm64-v8a" }
    }
    // Same key on every release, or Android refuses to update the installed app.
    val keystore = System.getenv("ANDROID_KEYSTORE")
    if (keystore != null) {
        signingConfigs.create("release") {
            storeFile = file(keystore)
            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = "grabbit"
            keyPassword = storePassword
        }
        buildTypes.getByName("release").signingConfig = signingConfigs.getByName("release")
    }
    // yt-dlp, ffmpeg and QuickJS ship as .so files that must be extracted to run.
    packaging { jniLibs { useLegacyPackaging = true } }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    val ytdl = "0.18.1"
    implementation("io.github.junkfood02.youtubedl-android:library:$ytdl")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:$ytdl")
}
