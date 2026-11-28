# Attended Seeker Work Runtime acceptance

Use a test phone running Android 15 or later with ARM64, Android work-profile support and no existing managed profile. Charge to at least 25%, free at least 200 MiB, and unlock the screen. The profile must be created through Android's setup UI. The Companion and its installed signing identity stay in place.

## Prepare the build

For the local lab, use Node.js 24, JDK 21, Android platform 35, build tools 35.0.0 and ADB. From the repository root, build a pair pinned to a fresh manifest key and start the loopback control plane. Keep the first terminal running.

```bash
lab="$(mktemp -d)"
printf 'Lab directory %s\n' "$lab"
npm ci --prefix services/control-plane
AGUS_NATIVE_DEVICE_TARGET=physical-arm64 bash apps/android/native-preview/build.sh "$lab"
export AGUS_PREVIEW_JOURNEY=physical
node scripts/product-preview/fixtures.mjs "$lab" serve
```

The CI push artifact contains disposable-signed APKs for install, launcher and profile qualification. For a downloadable pair that can also run the local workload, generate a private/public pair on your workstation and dispatch the workflow with **only the public key**. Keep the private key local. In a fresh directory run:

```bash
lab="$(mktemp -d)"
umask 077
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:prime256v1 -outform DER -out "$lab/manifest.der"
openssl pkcs8 -topk8 -inform DER -outform DER -nocrypt -in "$lab/manifest.der" | openssl base64 -A > "$lab/manifest.pkcs8"
openssl pkey -inform DER -in "$lab/manifest.der" -pubout -outform DER | openssl base64 -A > "$lab/public-input.b64"
rm "$lab/manifest.der"
gh workflow run physical-seeker-runtime.yml --ref feature/physical-seeker-runtime \
  -f manifest_public_b64="$(cat "$lab/public-input.b64")"
```

Download the `physical-seeker-test-apks` artifact from that dispatch into `$lab`. Verify `(cd "$lab" && sha256sum -c SHA256SUMS)` and compare `manifest.public.b64` to `public-input.b64` after stripping the newline. Start the same fixture server shown above using that directory.

## Run on the phone

1. In a second terminal, set `lab` to the printed directory. Confirm the phone is the intended ADB target. Seed the local campaign with `AGUS_PREVIEW_JOURNEY=physical node scripts/product-preview/fixtures.mjs "$lab" seed`. Run `adb reverse tcp:18765 tcp:18765` and `adb install "$lab/runtime.apk"`. The lab signer cannot update an existing runtime signed with another key. Use a dedicated test phone in that case.
2. Open **Set up device → Work Runtime preview** in Companion. In Work Runtime choose **Set up test work profile**, consent in Android, then open the briefcase-badged copy. Confirm personal apps remain under Personal and the original Runtime cannot enroll. For the local lab sign in as `reviewer@example.invalid` with `DisposablePilotPassword123`. Enroll for human testing. Enable the stop notification and open the foreground window. The local seed has already completed the disposable account's qualification exercise.
3. Open **Show my assignments**, review **Physical onboarding check**, and explicitly authorize it. Select **Allow Android installation source**, then **Stage reviewed APK** and **Review Android confirmation**. Approve Android's install dialog if it asks. Keep the fixture APK off the personal user. Launch the reviewed fixture and tap **Continue**, **Return to review**, and **Continue**. Confirm the counter reaches two, then tap **Finish attended test**.
4. Select **Remove fixture** and approve any Android confirmation. Confirm the clean profile. Open the assignment again and submit the steps, expected and actual result as a structured finding. A screenshot of Work apps or a read-only `adb shell pm list packages --user <work-id> app.agus.preview.fixture` can corroborate presence during testing and absence after removal. Check the personal user never had the fixture. Work-profile screen capture is disabled by policy.
5. Open a fresh foreground window and accept **Physical emergency stop**. Stage and launch the fixture again, then use **Stop test** in the Android notification. Verify execution ends and the fixture cannot relaunch. Remove the fixture and confirm cleanup. Run `AGUS_PREVIEW_JOURNEY=physical node scripts/product-preview/fixtures.mjs "$lab" review` and retain the signed receipt and campaign evidence. Revoke the installation, remove only the AGUS test profile, and run `adb reverse --remove tcp:18765`.

Record the Seeker OS build, API, ABI, profile provisioning result, tested APK digests, submitted assignment state, stop result and cleanup result. The operator should treat a missing notification, visible personal-profile fixture, continued execution after stop or unconfirmed cleanup as a failed acceptance.

## Hosted operator handoff

1. Use the existing Runtime release keystore and manifest public key from the authorized environment. Build with `AGUS_NATIVE_BUILD_TIER=private-preview AGUS_NATIVE_DEVICE_TARGET=physical-arm64 bash apps/android/native-preview/build.sh <fresh-dir>`. Supply the existing `AGUS_NATIVE_KEYSTORE_FILE`, `AGUS_NATIVE_KEYSTORE_PASSWORD`, `AGUS_NATIVE_KEY_ALIAS`, `AGUS_NATIVE_KEY_PASSWORD`, and `AGUS_NATIVE_MANIFEST_PUBLIC_FILE`. Compare the compiled pin to the SPKI derived from the hosted signer and the Runtime signer digest to the existing release certificate. Both APKs must share that Android signer. The hosted candidate uses the existing AGUS HTTPS origin.
2. Use the checksummed Neon ZIP and the existing deployment procedure in [DEPLOYMENT.md](../DEPLOYMENT.md). Keep the current deployment and configuration for rollback. Preserve the existing Postgres and HTTPS bindings. For the authorized hosted trial, enable `AGUS_PRODUCT_PILOT=private-preview` with the explicit member allowlist and set `AGUS_NATIVE_PHYSICAL_PREVIEW=1`. Append the exact fixture SHA-256, certificate SHA-256, package `app.agus.preview.fixture`, component `.TestActivity` and approved publisher person ID to `AGUS_NATIVE_REVIEWED_BUILDS`, preserving existing reviewed entries.
3. Have that publisher upload the fixture and create an invited `phone_human` / `human_test` campaign for the approved tester with `abi: arm64-v8a`, scenario `app-launch`, zero test units, no compensation and no training. If needed, the tester completes **Qualification exercise** in Runtime before accepting. Verify authenticated enrollment and the full test and stop procedures against HTTPS. Set the physical flag back to `0` to disable physical admission and renewal while preserving outstanding stop and cleanup requests.
