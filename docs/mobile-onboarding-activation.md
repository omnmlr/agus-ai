# AGUS mobile activation

The production APK keeps package `app.agus.companion` and uses the existing AGUS HTTPS origin. The APK now contains the Android work-profile controller. People install AGUS, sign in, register their phone, then use **Open isolated mode**. Android handles profile consent and installation consent for the reviewed workload. The work profile asks for a separate sign-in to the same account because Android isolates its data.

## Sign the release and the reviewed fixture

Use the founder workstation and the existing Companion keystore. Keep the existing P-256 workload signer and use its canonical base64 SPKI public key. Set the following environment variables from the approved stores.

- `AGUS_ANDROID_KEYSTORE_FILE`, `AGUS_ANDROID_KEY_ALIAS`, `AGUS_ANDROID_KEYSTORE_PASSWORD`, `AGUS_ANDROID_KEY_PASSWORD`
- `AGUS_NATIVE_MANIFEST_PUBLIC_FILE` pointing to the existing manifest public key file

On the Windows founder workstation, dispatch [Mobile phone onboarding](https://github.com/omnmlr/agus-ai/actions/workflows/mobile-phone-onboarding.yml) at the release branch with the existing public SPKI in `manifest_public_b64`. Download the **agus-mobile-apks** artifact for that run, check its `SHA256SUMS.txt` and confirm `manifest.public.b64` matches the operator’s public key. Clone or update the same revision, then run its existing DPAPI release script:

```powershell
.\scripts\android\Release-Companion.ps1 -OutputDirectory .\agus-signed-mobile `
  -UnsignedApk .\agus-mobile-apks\agus-mobile-release-unsigned.apk `
  -UnsignedReviewedFixture .\agus-mobile-apks\fixture-unsigned.apk `
  -SourceRevision (Get-Content .\agus-mobile-apks\REVISION.txt)
```

The script checks the approved Companion certificate and produces `agus-companion-release.apk`, `agus-reviewed-fixture.apk` and a release manifest with the exact reviewed digests. Give the founder only the Companion APK. On a workstation with the existing keystore already loaded in the environment, run the equivalent source build.

```bash
(cd apps/android && ./gradlew --no-daemon assembleRelease)
export AGUS_NATIVE_KEYSTORE_FILE="$AGUS_ANDROID_KEYSTORE_FILE"
export AGUS_NATIVE_KEY_ALIAS="$AGUS_ANDROID_KEY_ALIAS"
export AGUS_NATIVE_KEYSTORE_PASSWORD="$AGUS_ANDROID_KEYSTORE_PASSWORD"
export AGUS_NATIVE_KEY_PASSWORD="$AGUS_ANDROID_KEY_PASSWORD"
AGUS_NATIVE_CONTROLLER=companion AGUS_NATIVE_DEVICE_TARGET=physical-arm64 \
  AGUS_NATIVE_BUILD_TIER=private-preview bash apps/android/native-preview/build.sh ./mobile-fixture-output
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --print-certs apps/android/app/build/outputs/apk/release/app-release.apk
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --print-certs ./mobile-fixture-output/fixture.apk
sha256sum ./mobile-fixture-output/fixture.apk
```

Both signer digests must match the existing Companion certificate. Distribute only `app-release.apk` to the founder. The control plane distributes the reviewed fixture inside the work profile. The CI review APK uses a debug certificate and is suitable for disposable installations. The unsigned CI artifact covers registration, earnings and profile setup. Build from source with the approved public pin for a work-enabled production update.

## Deploy and enable the invited pilot

1. Record the live `mobileinfra` revision and rollback bundle on Neon project `old-fog-27608369`, branch `br-super-firefly-bgzy7s7x`. Verify `sha256sum -c SHA256SUMS.txt` in the operator archive and deploy its `agus-neon-function.zip` using the [existing Neon deployment procedure](../DEPLOYMENT.md#managed-https-target). Preserve the production database bindings, auth settings, Companion certificate, public origin and settlement settings.
2. Set `AGUS_PRODUCT_PILOT=private-preview` and `AGUS_NATIVE_PHYSICAL_PREVIEW=1` for the approved trial. Set `AGUS_PILOT_MEMBER_IDS` to the existing account IDs of the authorized contributor and publisher. Load `AGUS_NATIVE_MANIFEST_PKCS8` from the existing signer and confirm its public key matches the APK pin. Configure `AGUS_NATIVE_REVIEWED_BUILDS` with the exact signed fixture digest, package `app.agus.preview.fixture`, component `.TestActivity`, certificate digest and approved `publisherId`. Existing approved entries may be retained.
3. Sign in as that publisher, upload the exact signed fixture and launch an invited campaign for the founder’s account. Use runtime class `phone_cooperative`, kind `automated_test`, ABI `arm64-v8a`, scenario `app-launch`, actions `["describe","advance","describe"]`, and zero test units, compensation and training. This demonstration requires no settlement activation. A payout wallet can be linked independently under **Earnings**.
4. Verify production Postgres health and sign in on the signed app. Register the phone, verify its specs, install the Work copy using Android’s on-screen approval, enable the stop notification and qualify for reviewed app checks. Make yourself available, accept the invited assignment and approve Android’s install confirmation. Start the check, remove the test app, confirm cleanup and submit the verified result. In the personal copy check **Earnings**. An unpaid result can count as completed work after the publisher accepts it. It creates no payout.
5. If Android or the OEM blocks work profiles, phone registration, specifications, payout-wallet management and earnings remain available. Check the Android version, profile policy and whether a work or private profile already exists. Use a compatible Android 15+ ARM64 phone to test the isolated lane. If the older standalone AGUS Runtime owns an existing profile, finish its cleanup and remove that AGUS profile from the older Work app before setting up the new profile. Use **Remove isolated mode** in the Work copy or Android’s work profile settings to clear the profile. Roll back with the recorded bundle and bindings if the hosted rollout fails.

On Windows, load the existing `AGUS_NATIVE_MANIFEST_PKCS8` secret into the operator PowerShell process. If using the existing Neon CLI login, set `NEON_API_KEY` in the same process from the authorized session. Run this preflight with the actual values from the operator records. The publisher and contributor must use separate accounts on the hosted control plane.

```powershell
$preview = @{
  FunctionZip = $candidateZip
  FunctionSha256 = $verifiedCandidateSha256
  CompanionApk = $signedCompanionApk
  RollbackZip = $activeDeploymentZip
  RollbackSha256 = $verifiedRollbackSha256
  ExpectedActiveDeployment = $activeDeploymentId
  ReviewedFixture = $signedFixtureApk
  ManifestPublicFile = $operatorPublicPinFile
  PublisherId = $publisherId
  ContributorId = $contributorId
}
.\deploy\neon\Activate-Companion.ps1 @preview
# With the live deployment and rollback bundle confirmed
.\deploy\neon\Activate-Companion.ps1 @preview -Activate
```

The activation script checks both APK signatures, the fixture activity permission, and the manifest pin in both APKs against the operator key. It checks that the certificate matches the live Companion association and that the pilot changes from disabled to authentication-required after rollout. It inherits hosted bindings and checks for the prior disabled state after rollback. Use the signed fixture itself for the publisher upload.

## Paid Devnet acceptance

Record the successful attended ARM64 run, cleanup, and accepted publisher review before enabling any paid physical lane. Payment requires both a physical assignment rule scoped to the reviewed fixture and a Devnet settlement service configured for the campaign’s funding quote and independent transaction verification. Keep the Neon settlement bindings disabled. The existing Stockholm settlement override runs with the mounted operator keypair and requires an approved API cutover for funded campaign routes. Verify that cutover and the historical financial service separately before enabling the worker.

The Android emulator workflow checks registration, device management, account earnings, unsupported-hardware messaging and a separately compiled local work-profile fixture. The local test build stays in CI. Complete the ARM64 work-profile and assignment checks on the actual handset before announcing physical support.
