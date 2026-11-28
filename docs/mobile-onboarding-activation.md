# AGUS mobile activation

The production APK keeps package `app.agus.companion` and uses the existing AGUS HTTPS origin. The APK now contains the Android work-profile controller. People install AGUS, sign in, register their phone, then use **Open isolated mode**. Android handles profile consent and installation consent for the reviewed workload. The work profile asks for a separate sign-in to the same account because Android isolates its data.

## Sign the release and the reviewed fixture

Use the founder workstation and the existing Companion keystore. Keep the existing P-256 workload signer and use its canonical base64 SPKI public key. Set the following environment variables from the approved stores.

- `AGUS_ANDROID_KEYSTORE_FILE`, `AGUS_ANDROID_KEY_ALIAS`, `AGUS_ANDROID_KEYSTORE_PASSWORD`, `AGUS_ANDROID_KEY_PASSWORD`
- `AGUS_NATIVE_MANIFEST_PUBLIC_FILE` pointing to the existing manifest public key file

On the Windows founder workstation, dispatch [Mobile phone onboarding](https://github.com/omnmlr/agus-ai/actions/workflows/mobile-phone-onboarding.yml) at the release branch with the existing public SPKI in `manifest_public_b64`. Download the **agus-mobile-apks** artifact for that run, check its `SHA256SUMS.txt` and confirm `manifest.public.b64` matches the operator’s public key. Clone or update the same revision, then run its existing DPAPI release script:

```powershell
.\deploy\neon\Activate-Companion.ps1 -Mode SignRelease -SignedOutputDirectory .\agus-signed-mobile `
  -UnsignedCompanion .\agus-mobile-apks\agus-mobile-release-unsigned.apk `
  -UnsignedReviewedFixture .\agus-mobile-apks\fixture-unsigned.apk `
  -ReleaseRevision (Get-Content .\agus-mobile-apks\REVISION.txt)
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

## Activate the integrated paid release

Use the APK and Stockholm host artifacts from the same release revision. The paid release is Companion version 0.3.0 and version code 3. The earlier signed 0.2.0 APK is a preview. Dispatch the release build with the existing public SPKI and run the signing step above with the protected production Companion certificate. Sign both the APK and the new reviewed fixture. The fixture goes to the publisher for upload.

The production origin stays `https://agusai.grindcity.app`. The existing Stockholm AGUS stack runs the production API and its single reconciliation worker while the Neon Function is in API maintenance. The mobile release uses the existing database, Google and Resend settings, payout identities and edge. The Stockholm operator reuses the approved AGUS vhost and signer. The financial application stays on its own route and Compose project.

1. Verify the deployment checksums and extract **agus-stockholm-paid-host** to a private staged directory on the existing Stockholm EC2 instance. Confirm the approved AGUS edge route, protected `/etc/agus-ai/runtime.env` and read-only campaign signer are in place. Copy the auth and database settings through the existing operator procedure. Do not reuse an unrelated database, redirect URL or settlement identity.
2. Load the existing manifest signing key and Neon credential into the protected workstation process. Sign in as the demo publisher while Neon is still active and load that session in `AGUS_DEMO_PUBLISHER_TOKEN`. Supply the publisher, contributor and a third existing dispute reviewer. Each account must be distinct. Keep the reviewer outside the invited contributor list. Populate the existing `$preview` argument map from the [PowerShell example below](#deploy-an-unpaid-neon-preview), omit its rollback ZIP arguments and add `ReviewerId`, `StockholmSshAlias`, `StockholmReleaseDirectory` and `ReleaseRevision`. Set `ExpectedActiveDeployment` to the current verified Neon deployment ID.
3. Run the same operator script through these phases.

```powershell
.\deploy\neon\Activate-Companion.ps1 @preview -Mode PaidPreflight
.\deploy\neon\Activate-Companion.ps1 @preview -Mode PauseNeon -Activate
# Set $preview.ExpectedActiveDeployment to the returned maintenance deployment ID.
.\deploy\neon\Activate-Companion.ps1 @preview -Mode StartStockholm -Activate
# Apply the approved AGUS vhost route on the existing edge. Keep the same HTTPS domain.
.\deploy\neon\Activate-Companion.ps1 @preview -Mode VerifyPaid -Activate
```

`PauseNeon` stages the reviewed images and separate protected runtime bindings on Stockholm. It then changes only `AGUS_NEON_API_MAINTENANCE` on Neon and verifies both the native invocation URL and public domain are paused. Neon inherits the exact active source bundle on this configuration-only update. The paid path therefore preserves deployment 10’s source for rollback without importing a substitute ZIP. `StartStockholm` requires both maintenance checks, verifies the original Neon publisher session and expected identity against the Stockholm API on loopback, and checks the Devnet funding route before the public edge can be switched. `VerifyPaid` checks production health, the installed certificate association, private pilot authentication and the hosted Devnet USDC funding API.

4. In the personal copy of AGUS, the contributor connects a Devnet payout wallet. The publisher uses a distinct, verified Devnet funding wallet and uploads the signed permissionless fixture. Create an invited campaign with `phone_cooperative`, `automated_test`, `arm64-v8a`, `app-launch`, actions `["describe","advance","describe"]`, zero test units and training disabled. Enter the founder-approved Devnet test USDC amount and disclose any partial payout. Request the quote and authorize the exact transfer in the funding wallet. Verify the finalized funding transaction before publishing.
5. On the physical phone, register, open isolated mode, enroll in the Work copy, enable the stop notification, become available, accept the paid terms, and approve the reviewed APK in Android. Run the check, clean up and submit the signed result. The publisher reviews the submission. Verify the payout signature, mint, destination and finalized amount independently on Devnet. Check the settled entry in the personal AGUS earnings screen.

For rollback after the paid service has taken work, drain active leases, resolve disputes, finish outstanding payouts and request campaign refunds. Move the approved AGUS route back to paused Neon before running `StopStockholm -Activate` and then `ResumeNeon -Activate` with the maintenance deployment ID. The script checks for active work and outstanding escrow before stopping Stockholm, confirms that the stack is stopped before resuming Neon, and restores the original source via a configuration-only update.

## Deploy an unpaid Neon preview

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

The Android emulator workflow checks registration, device management, account earnings, unsupported-hardware messaging and a separately compiled local work-profile fixture. The local test build stays in CI. Complete the ARM64 work-profile and assignment checks on the actual handset before announcing physical support.
