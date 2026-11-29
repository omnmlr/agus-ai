pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        if (providers.environmentVariable("AGUS_ANDROID_CENTRAL_MIRROR").orNull == "1") {
            maven("https://maven-central.storage-download.googleapis.com/maven2")
        } else {
            mavenCentral()
        }
        gradlePluginPortal()
    }
}
plugins {
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        if (providers.environmentVariable("AGUS_ANDROID_CENTRAL_MIRROR").orNull == "1") {
            maven("https://maven-central.storage-download.googleapis.com/maven2")
        } else {
            mavenCentral()
        }
    }
}

rootProject.name = "AGUSCompanion"
include(":app")
