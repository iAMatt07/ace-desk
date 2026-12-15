plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.aceaccess.desk"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.aceaccess.desk"
        minSdk = 26
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
    }
    // Chave fixa (ACE_KEYSTORE, montada pelo CI a partir do segredo ACE_ANDROID_KEY_PASS):
    // com ela, cada versao nova instala por cima da anterior. Sem o segredo, usa a de debug.
    val aceKeystore = System.getenv("ACE_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).exists() }
    signingConfigs {
        if (aceKeystore != null) {
            create("ace") {
                storeFile = file(aceKeystore)
                storeType = "PKCS12"
                storePassword = System.getenv("ACE_KEY_PASS")
                keyAlias = "acedesk"
                keyPassword = System.getenv("ACE_KEY_PASS")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (aceKeystore != null) signingConfigs.getByName("ace")
                else signingConfigs.getByName("debug")
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
