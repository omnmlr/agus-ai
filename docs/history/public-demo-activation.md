# AGUS public hackathon release

> Historical runbook from before public activation. See the [current release status](../public-hackathon-release.md).

Judges can download AGUS at `https://agusai.grindcity.app/downloads/agus.apk` after activation. An ordinary account can register a phone, inspect its capabilities, link a wallet and view earnings. On the supported Android emulator, the same account can consent to a managed work profile and run the reviewed offline demonstration. The app removes the fixture before submitting the verified result. The demonstration pays zero and requires no reviewer. Funded campaign publishing and disputes retain separate permissions.

## Sign and activate on the owner workstation

Extract `agus-mobile-apks` and `agus-mobile-operator` from the same pinned GitHub Actions run. Verify both `SHA256SUMS.txt` lists and confirm that the `REVISION.txt` files match. Preserve the operator archive layout for the signing helpers. Use the Windows workstation with the existing AGUS production signing store and Android SDK build-tools 35.0.0. Load the existing workload manifest key into `AGUS_NATIVE_MANIFEST_PKCS8` from the protected store. The script reads Neon access from the existing protected deployment store or `NEON_API_KEY`.

From the parent directory of the two extracted archives, run the command below. Use the currently active `mobileinfra` deployment ID and the trusted ZIP and recorded digest for that exact deployment. The last audited active deployment was 10. The script verifies the APK certificate and manifest key, preserves the existing domain and authentication settings, verifies the live download byte for byte, and restores the previous bundle if post-deployment verification fails.

```powershell
$operator = '.\agus-mobile-operator'
$apks = '.\agus-mobile-apks'
$functionSha = ((Get-Content "$operator\SHA256SUMS.txt" | Where-Object { $_ -match '  agus-neon-function\.zip$' }) -split '\s+')[0]
& "$operator\Activate-Companion.ps1" -Mode PublicRelease -Activate `
  -FunctionZip "$operator\agus-neon-function.zip" -FunctionSha256 $functionSha `
  -UnsignedCompanion "$apks\agus-mobile-release-unsigned.apk" `
  -UnsignedReviewedFixture "$apks\fixture-unsigned.apk" `
  -ManifestPublicFile "$apks\manifest.public.b64" `
  -ReleaseRevision (Get-Content "$apks\REVISION.txt").Trim() `
  -SignedOutputDirectory '.\agus-public-signed' `
  -ExpectedActiveDeployment 10 `
  -RollbackZip '<verified ZIP for the current active deployment>' `
  -RollbackSha256 '<its recorded SHA-256>'
```

Omit `-Activate`, `-RollbackZip` and `-RollbackSha256` to generate and verify the signed bundle without changing Neon. To activate with that signed pair later, use `-CompanionApk` and `-ReviewedFixture` in place of the two unsigned inputs and use a fresh output directory. Leave publisher and reviewer options empty for public demo access alone. This rollout keeps the existing settlement settings. Any future enablement of funded Devnet campaigns uses the existing separate settlement and publisher checks.

## Verify the public path

1. Open `https://agusai.grindcity.app` in a signed-out browser. Follow **Download for Android**, install the APK and create an ordinary account.
2. Register the Android 15 AOSP x86_64 test device. Check hardware details and earnings, then link a disposable Solana Mobile test wallet where supported.
3. Open isolated mode, accept Android’s profile prompts and sign into the same account in the Work copy. Qualify, open availability, select the reviewed demonstration and authorize the run and installation.
4. Run the check, remove the fixture, confirm cleanup and submit. Check that a completed demonstration appears in earnings with zero compensation. Remove isolated mode. The test scope is the emulator and Solana Mobile test wallet.
