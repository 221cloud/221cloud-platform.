plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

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