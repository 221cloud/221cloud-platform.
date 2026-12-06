plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val releaseSigningEnabled = providers.gradleProperty("releaseSigning").orNull == "true"

android {
    namespace = "com.cloud221.nexusai"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.cloud221.nexusai"
        minSdk = 26
        targetSdk = 35
        versionCode = 3
        versionName = "0.3.0"
        buildConfigField(
            "String",
            "NEXUS_AI_URL",
            "\"https://221cloud-platform.elhadjidame-sall.workers.dev/nexus-ai/\""
        )
    }

    if (releaseSigningEnabled) {
        signingConfigs {
            create("release") {
                storeFile = file(System.getenv("ANDROID_KEYSTORE_PATH")
                    ?: throw GradleException("ANDROID_KEYSTORE_PATH is required for signed releases."))
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                    ?: throw GradleException("ANDROID_KEYSTORE_PASSWORD is required for signed releases.")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                    ?: throw GradleException("ANDROID_KEY_ALIAS is required for signed releases.")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
                    ?: throw GradleException("ANDROID_KEY_PASSWORD is required for signed releases.")
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            if (releaseSigningEnabled) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}