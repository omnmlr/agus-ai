# AGUS AI hackathon release

See the [published release status](public-hackathon-release.md) and [finalized Devnet transactions](devnet-evidence.md).

The sprint branch is `release/final-hackathon-sprint`. It starts at `573c8f3`, the public release candidate that contains the integrated website and the attended ARM64 groundwork. Release artifacts carry their source revision and SHA-256 manifests.

## Build and verify the integrated revision

Use Node 24, JDK 21, Android API 35, Android Build Tools 35.0.0, Agave 4.4.2 and Anchor CLI 1.2.0.

```sh
npm ci
for project in apps/web services/control-plane services/settlement services/attestation deploy/neon; do
  npm ci --prefix "$project"
done
npm test
npm test --prefix services/control-plane
npm test --prefix services/settlement
npm test --prefix services/attestation
npm test --prefix apps/web
npm test --prefix deploy/neon
npm run build --prefix apps/web
(cd apps/android && ./gradlew --no-daemon assembleDebug testDebugUnitTest assembleRelease)
cargo build-sbf --manifest-path programs/agus-receipts/Cargo.toml -- --locked
AGUS_RECEIPTS_SBF="$PWD/programs/agus-receipts/target/deploy/agus_receipts.so" \
  node --test services/settlement/agus-receipts.svm.mjs
```

For the hosted candidate, use the artifacts from one run of [Mobile phone onboarding](https://github.com/omnmlr/agus-ai/actions/workflows/mobile-phone-onboarding.yml) on the sprint branch. Check the uploaded manifests against the commit. For a production candidate, dispatch the workflow with the existing workload P-256 public SPKI in `manifest_public_b64`.

| Artifact | Contents |
| --- | --- |
| `agus-mobile-apks` | Debug review APK, unsigned release APK, signer observation, revision and hashes. With the existing public pin, it also builds the unsigned reviewed fixture. |
| `agus-mobile-operator` | Neon source ZIP, PowerShell activation script, release signing tools and existing App Links association file. The founder’s signing step embeds the approved APK pair. |
| `agus-stockholm-paid-host` | Checksummed API and web images, Compose overlays, runtime binding template and Stockholm operator scripts. |
| `agus-receipts-program` | Compiled SBF, committed IDL, source revision and hashes. |

The same Neon and Stockholm artifacts can be built locally from the committed revision.

```sh
npm run --prefix deploy/neon build -- "$PWD/deploy/neon/dist"
(cd deploy/neon/dist && zip -X agus-neon-function.zip index.mjs && unzip -t agus-neon-function.zip)
bash deploy/neon/verify-local.sh
bash deploy/package.sh HEAD /tmp
```

## Sign the Android release

Use the existing Windows founder workstation and DPAPI Companion signing store. After validating the artifact hashes, sign both APKs from the same CI run.

```powershell
$apks = '.\agus-mobile-apks'
$out = '.\agus-final-signed'
.\deploy\neon\Activate-Companion.ps1 -Mode SignRelease `
  -UnsignedCompanion "$apks\agus-mobile-release-unsigned.apk" `
  -UnsignedReviewedFixture "$apks\fixture-unsigned.apk" `
  -ReleaseRevision (Get-Content "$apks\REVISION.txt").Trim() `
  -SignedOutputDirectory $out
$signer = Join-Path $env:ANDROID_HOME 'build-tools\35.0.0\apksigner.bat'
& $signer verify --print-certs "$out\agus-companion-release.apk"
& $signer verify --print-certs "$out\agus-reviewed-fixture.apk"
Copy-Item "$out\agus-companion-release.apk" (Join-Path $env:USERPROFILE 'Downloads\agus-companion-release.apk')
Get-FileHash (Join-Path $env:USERPROFILE 'Downloads\agus-companion-release.apk') -Algorithm SHA256
```

Both APKs must report certificate SHA-256 `E2:7B:CA:DF:EB:5E:89:61:69:88:BD:46:C9:D3:20:1A:D5:B6:23:46:00:6C:71:81:67:80:FD:44:C3:E2:EE:1B`. Confirm the file digest against the signed artifact’s checksum manifest. The package is `app.agus.companion`, version code 5. [Official Android template provenance](../apps/android/TEMPLATE.md)

## Devnet receipt program

AGUS exposes campaign commitments through `GET /api/v1/campaigns/{id}/commitments` to the campaign owner. The route requires finalized escrow funding for the exact campaign revision. It exports receipts for accepted compensation backed by the runtime’s verified signed execution and cleanup digests. The operator client independently matches the finalized Devnet funding transaction to its quote and publishes the commitment and receipts using the designated authority and verifier. Escrow and the existing settlement worker issue and reconcile payouts. On-chain receipts record settlement eligibility and SAS continues to verify signed execution attestations.

The finalized Devnet program address is `77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV`. The deployed bytes match the compiled SBF. AGUS verified the deployment, campaign initialization and receipt registration through finalized RPC reads. [Devnet program](https://explorer.solana.com/address/77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV?cluster=devnet) · [Devnet evidence](final-sprint-devnet-evidence.json)

A new deployment requires the corresponding program keypair and a funded, authorized Devnet deployer. Confirm the program key matches the declared address before deployment. With an alternative founder-managed program identity, update `declare_id!` and the Anchor config, regenerate the IDL, rebuild and rerun LiteSVM.

```sh
solana-keygen pubkey "$AGUS_RECEIPTS_PROGRAM_KEYPAIR_FILE"
solana --url devnet --keypair "$AGUS_DEVNET_DEPLOYER_FILE" balance
solana --url devnet --keypair "$AGUS_DEVNET_DEPLOYER_FILE" --commitment finalized \
  program deploy --use-rpc --program-id "$AGUS_RECEIPTS_PROGRAM_KEYPAIR_FILE" \
  --output json programs/agus-receipts/target/deploy/agus_receipts.so
solana --url devnet --commitment finalized program show 77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV
node services/settlement/publish-receipts.mjs "$AGUS_CONTROL_PLANE_ORIGIN" "$AGUS_CAMPAIGN_ID"
```

For the publisher, set `AGUS_OWNER_SESSION`, `AGUS_RECEIPTS_AUTHORITY_FILE` and `AGUS_RECEIPTS_VERIFIER_FILE` from the approved identity stores. `AGUS_DEVNET_RPC_URL` is optional. Collect the finalized deployment signature, program account and publisher output. Then verify the initialize and receipt signatures with `solana --url devnet confirm -v <signature>` and inspect the reported PDAs through [Solana Explorer](https://explorer.solana.com/?cluster=devnet). The publisher is safe to rerun against matching finalized accounts.

To regenerate the IDL, run `anchor idl build -o idl.json` from `programs/agus-receipts`. LiteSVM checks campaign initialization, signer constraints, per-assignment reward, cumulative budget, duplicate assignment and evidence, and closure. [Program source](../programs/agus-receipts/src/lib.rs) · [IDL](../programs/agus-receipts/idl.json) · [Client](../services/settlement/agus-receipts.mjs)

## Pollar and exact campaign funding

The founder configured the test application and its publishable key in the Stockholm runtime. A finalized payment through the hosted release remains unverified. For reproducing the integration, set `AGUS_POLLAR_PUBLISHABLE_KEY` in the protected Stockholm runtime environment to the approved Solana-enabled `pub_testnet_` key. Allowlist the existing AGUS HTTPS origin in the Pollar application. Use the developer’s verified external Devnet wallet with SOL for fees and the same six-decimal Devnet USDC mint already pinned by AGUS. On the campaign’s funding panel, select **Fund with Pollar**. Sign in with Solana and approve the exact quoted transfer. Pollar’s external wallet SDK signs the serialized message. The AGUS API verifies the signature and unchanged instruction bytes, broadcasts the signed transaction on the pinned cluster and reconciles finality using the existing escrow checks.

The direct browser wallet path uses the same transaction and verification. The current integration supports external wallet authorization. Embedded AGUS Pocket requires a separately verified Solana Devnet recovery, balance and authorized-transfer flow. Direct payouts go to the wallet pinned at assignment acceptance. [Pollar SDK](https://github.com/pollar-xyz/pollar) · [Solana wallet adapter](https://github.com/pollar-xyz/pollar/tree/main/packages/solana-wallet-standard-adapter)

## Attended physical acceptance and activation

1. On a compatible Android 15+ ARM64 phone, install the production-signed APK and confirm Android associates the existing App Links with AGUS. Sign in, register the device and verify the reported hardware.
2. Verify a distinct Devnet payout wallet through Mobile Wallet Adapter. Test cancellation and denial, then replacement and disconnection before accepting a funded assignment.
3. Provision the managed profile with explicit OS consent. Sign in to the same account in the Work copy, qualify, enable the stop notification and become available.
4. Use the restricted unpaid attended ARM64 path first. Check that the expected reviewed APK and signer are admitted, that an unrelated package is refused and that the emergency stop prevents further work. Confirm fixture removal, installation restriction and cleanup evidence.
5. Record the device, APK digest, signer digest and attended result. Once accepted and the hosting rollback safeguard is available, follow the protected activation runbook. Keep `AGUS_NATIVE_PHYSICAL_DEVNET` gated until physical acceptance is recorded.
6. Open an invited, operator-reviewed cooperative campaign using the signed offline fixture. Use a separate publisher and dispute reviewer. Fund it with the verified developer wallet, confirm finality, publish, accept on the phone and repeat execution and cleanup. Review the result and verify the finalized payout, mint, amount and immutable destination from the personal copy’s Earnings page.

Preserve the documented bindings for the AGUS database, provider bootstrap, public origin, auth, Android certificate, reviewed APK, pilot accounts, manifest signer and Devnet settlement. Use `PaidPreflight`, `PauseNeon`, `StartStockholm` and `VerifyPaid` in the existing operator runbook for the paid cutover. [Protected signing and activation](mobile-onboarding-activation.md#activate-the-integrated-paid-release) · [Neon public release and rollback](public-hackathon-release.md)

## Demonstration sequence

| Time | Show |
| --- | --- |
| 0:00 to 0:35 | Open the workspace, select the project and reviewed APK, and show eligibility, work instructions, reward, prize pool and supported assignments. |
| 0:35 to 1:00 | Approve the quoted transfer, show its finalized Devnet signature and publish. Use the Pollar button once the approved app key and a finalized payment through that route are available. |
| 1:00 to 1:35 | Show wallet ownership approval in the native Companion, the qualified device and the assignment’s terms. |
| 1:35 to 2:20 | Show consent, the reviewed workload, cleanup confirmation, submitted evidence and owner review. |
| 2:20 to 2:50 | Show Earnings and the exact finalized Devnet payout in Explorer. Include the AGUS receipt and SAS evidence when verified. |

Use the emulator acceptance and finalized Devnet evidence in the demonstration. The sprint verified a 1.7 USDC deposit, a 0.7 USDC payout, a 0.2 USDC partial award, a 0.8 USDC refund and an AGUS execution receipt on Devnet. The physical and hosted Pollar paths still need their own acceptance evidence. [Prior funded and SAS acceptance](phase-2-3/evidence/devnet-2026-11-28/README.md)

The [pinned Windows signing and Stockholm operator transfer handoff](final-signing-and-stockholm.md) covers the accepted build and existing production identities.
