# Production signing and Stockholm operator transfer

Build revision `2d87897d1b82e6c415f122cc5b4a7d21f10fff91` is the accepted candidate. The [passing GitHub Actions run](https://github.com/omnmlr/agus-ai/actions/runs/46226030359) contains its review build and unsigned release. The run used default inputs. Dispatch the pinned revision with the existing workload P-256 public pin to produce the unsigned Companion and reviewed fixture as a matched pair.

## Build and sign on the Windows owner workstation

Use the Windows user account that can unlock the DPAPI backup. Set the confirmed local path to the existing backup and the existing workload public SPKI file. Use Android Build Tools 35.0.0.

```powershell
$backup = 'C:\Users\USER.agus-deployment\agus-ai-signing-backup.dpapi'
$manifestPublicFile = '<existing workload public SPKI file>'
$ref = 'release/hackathon-signing-2d87897'
$revision = '2d87897d1b82e6c415f122cc5b4a7d21f10fff91'
if (!(Test-Path -LiteralPath $backup -PathType Leaf)) { throw 'Set the exact backup path for this Windows user.' }
$publicPin = (Get-Content -Raw -LiteralPath $manifestPublicFile).Trim()
gh workflow run mobile-phone-onboarding.yml -R omnmlr/agus-ai --ref $ref -f "manifest_public_b64=$publicPin" -f package_only=true
```

Wait for the run to succeed. Extract `agus-mobile-apks` and run this from the accepted source checkout.

```powershell
$apks = '.\agus-mobile-apks'
if ((Get-Content "$apks\REVISION.txt").Trim() -ne $revision) { throw 'APK artifact revision mismatch.' }
Get-Content "$apks\SHA256SUMS.txt" | ForEach-Object {
  $want, $name = $_ -split '\s+', 2
  $file = Join-Path $apks ($name.Trim().TrimStart('*'))
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne $want) { throw "Checksum mismatch for $file" }
}
if ((Get-Content -Raw "$apks\manifest.public.b64").Trim() -ne $publicPin) { throw 'Workload pin mismatch.' }
$out = Join-Path $env:LOCALAPPDATA "AGUS\hackathon-signed-$($revision.Substring(0,7))"
.\deploy\neon\Activate-Companion.ps1 -Mode SignRelease `
  -CompanionSigningStore $backup `
  -UnsignedCompanion "$apks\agus-mobile-release-unsigned.apk" `
  -UnsignedReviewedFixture "$apks\fixture-unsigned.apk" `
  -ReleaseRevision $revision -SignedOutputDirectory $out
$apk = Join-Path $out 'agus-companion-release.apk'
$download = Join-Path $env:USERPROFILE 'Downloads\agus-companion-release.apk'
if (Test-Path -LiteralPath $download) { throw 'Choose a fresh download filename to preserve the existing APK.' }
Copy-Item -LiteralPath $apk -Destination $download
Get-FileHash -Algorithm SHA256 -LiteralPath $download
```

The signing entry point validates the expected Companion certificate `E2:7B:CA:DF:EB:5E:89:61:69:88:BD:46:C9:D3:20:1A:D5:B6:23:46:00:6C:71:81:67:80:FD:44:C3:E2:EE:1B` and checks that the reviewed fixture uses that certificate. It expects the existing Companion DPAPI payload format. If the named backup uses a broader archive format, restore it through the existing Windows backup workflow and pass the restored Companion signing store. Keep the signed fixture in the protected release directory.

## Encrypt the existing Devnet settlement operator

Use Git Bash or another Bash shell with OpenSSL and `solana-keygen` on the source workstation. Compare the Stockholm RSA public PEM fingerprint with the fingerprint provided through the approved operator channel.

```sh
openssl pkey -pubin -in stockholm-rsa-public.pem -outform DER | openssl dgst -sha256
bash deploy/stockholm/prepare-operator-transfer.sh \
  /private/path/settlement-operator.json stockholm-rsa-public.pem ./settlement-operator.rsa-oaep
```

The helper derives the public address and requires `UAEngDfn4nHQZhKj2QXRmf58WLxqnAM8F3CkKCaHhJn`. It uses SHA-256 for RSA-OAEP and MGF1 and prints the ciphertext’s SHA-256. Direct OAEP supports a plaintext length of the modulus size in bytes minus 66. If the file is larger than that capacity, request a larger approved RSA public key.

After authorization, transfer the ciphertext and checksum through the approved Stockholm channel. Decrypt into a private staging directory on the existing server and verify the restored address.

```sh
umask 077
stage=$(mktemp -d)
openssl pkeyutl -decrypt -inkey "$STOCKHOLM_RSA_PRIVATE_PEM" \
  -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 \
  -in settlement-operator.rsa-oaep -out "$stage/campaign-operator.json"
test "$(solana-keygen pubkey "$stage/campaign-operator.json")" = UAEngDfn4nHQZhKj2QXRmf58WLxqnAM8F3CkKCaHhJn
```

The protected server destination is `/etc/agus-ai/campaign-operator.json`. Use the existing server staging procedure and file ownership before mounting it read-only. Physical acceptance is deferred. The submission can use the passed emulator and Fake Wallet evidence. [Fake Wallet acceptance](https://github.com/omnmlr/agus-ai/actions/runs/46226028385)
