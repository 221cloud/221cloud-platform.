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
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"https://221cloud-platform.elhadjidame-sall.workers.dev/\"")
    }
    buildFeatures { buildConfig = true }
}
