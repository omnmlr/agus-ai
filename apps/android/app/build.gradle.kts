import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

plugins {
    alias(libs.plugins.android.application)
}

val signing = listOf(
    "AGUS_ANDROID_KEYSTORE_FILE", "AGUS_ANDROID_KEYSTORE_PASSWORD",
    "AGUS_ANDROID_KEY_ALIAS", "AGUS_ANDROID_KEY_PASSWORD",
).map { providers.environmentVariable(it).orNull?.takeIf(String::isNotEmpty) }
val releaseSigning = signing.all { it != null }
require(releaseSigning || signing.all { it == null }) {
    "Set all four AGUS Android release signing environment variables"
}
val manifestPinFile = providers.environmentVariable("AGUS_NATIVE_MANIFEST_PUBLIC_FILE")
val localWorkTest = providers.gradleProperty("agusWorkProfileTest").orNull == "1"
require(!localWorkTest || (gradle.startParameter.taskNames == listOf("assembleDebug")
    && manifestPinFile.isPresent && !releaseSigning)) {
    "The work-profile emulator fixture can only build a pinned assembleDebug test APK"
}
require(!releaseSigning || manifestPinFile.isPresent) {
    "Set AGUS_NATIVE_MANIFEST_PUBLIC_FILE to enable signed release workloads"
}

val runtimeSources = layout.buildDirectory.dir("generated/workRuntime")
val sharedRuntime = fileTree("../native-preview/runtime") { include("*.java") }
val prepareWorkRuntime = tasks.register("prepareWorkRuntime") {
    inputs.property("localWorkTest", localWorkTest)
    inputs.files(sharedRuntime)
    manifestPinFile.orNull?.let { inputs.file(file(it)) }
    outputs.dir(runtimeSources)
    doLast {
        val destination = runtimeSources.get().asFile
        delete(destination)
        destination.mkdirs()
        sharedRuntime.forEach { source ->
            destination.resolve(source.name).writeText(source.readText().replace(
                "package app.agus.runtime.preview;", "package app.agus.companion.runtime;\n\nimport app.agus.companion.R;",
            ))
        }
        val pin = manifestPinFile.orNull?.let { file(it).readText().trim() }.orEmpty()
        if (manifestPinFile.isPresent) {
            try {
                val key = KeyFactory.getInstance("EC").generatePublic(
                    X509EncodedKeySpec(Base64.getDecoder().decode(pin)),
                ) as ECPublicKey
                val p256 = AlgorithmParameters.getInstance("EC")
                p256.init(ECGenParameterSpec("secp256r1"))
                require(key.params.curve == p256.getParameterSpec(ECParameterSpec::class.java).curve
                    && Base64.getEncoder().encodeToString(key.encoded) == pin)
            } catch (invalid: Exception) {
                throw GradleException("Supply the existing operator P-256 manifest public key as canonical base64", invalid)
            }
        }
        val target = if (localWorkTest) "emulator" else "physical-arm64"
        val origin = if (localWorkTest) "http://127.0.0.1:18765/api/v1" else "https://agusai.grindcity.app/api/v1"
        destination.resolve("PreviewConfig.java").writeText("""
            package app.agus.companion.runtime;
            final class PreviewConfig {
                static final String MANIFEST_KEY = "$pin";
                static final String TIER = "public-demo";
                static final String DEVICE_TARGET = "$target";
                static final String ORIGIN = "$origin";
                static final String CONTROLLER = "app.agus.companion";
                static final String TEST_PERMISSION = "app.agus.companion.WORK_TEST";
                static final java.util.Set<String> REVIEWED_PACKAGES = java.util.Set.of("app.agus.preview.fixture");
            }
        """.trimIndent())
    }
}
tasks.named("preBuild") { dependsOn(prepareWorkRuntime) }

android {
    namespace = "app.agus.companion"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.agus.companion"
        minSdk = 28
        targetSdk = 35
        versionCode = 5
        versionName = "0.5.0"
    }

    buildFeatures { buildConfig = true }

    sourceSets.named("main") {
        res.srcDirs("../branding/res", "../native-preview/runtime/res")
        java.srcDir(runtimeSources.get().asFile)
        java.srcDir("../../../packages/cooperative-android/src")
    }

    if (releaseSigning) {
        val identity = signingConfigs.create("release") {
            storeFile = file(signing[0]!!)
            storePassword = signing[1]
            keyAlias = signing[2]
            keyPassword = signing[3]
        }
        buildTypes.named("release") { signingConfig = identity }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(libs.androidx.activity)
    implementation(libs.mobile.wallet.adapter)
    implementation(libs.okhttp)
    testImplementation(libs.junit)
}
