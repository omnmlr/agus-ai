# AGUS AI documentation

Start with the [release and verification status](public-hackathon-release.md), [Devnet transactions](devnet-evidence.md), or [local setup](#local-setup).

## Implementation

| Area | Source and documentation |
| --- | --- |
| Native Android Companion | [Build and setup](../apps/android/README.md), [Kotlin launcher](../apps/android/app/src/main/kotlin/app/agus/companion/MainActivity.kt), [managed-profile runtime](../apps/android/native-preview/runtime/) |
| Solana Mobile | [Official Kotlin scaffold provenance](../apps/android/TEMPLATE.md), [Mobile Wallet Adapter client](../apps/android/app/src/main/java/app/agus/companion/DevnetWallet.java), [Fake Wallet acceptance](https://github.com/omnmlr/agus-ai/actions/runs/46226028385) |
| Web | [Landing page source](../apps/web/scripts/home.mjs), [developer console source](../apps/web/public/console.html), [web setup](../apps/web/README.md) |
| On-chain execution receipts | [Anchor Rust program](../programs/agus-receipts/src/lib.rs), [IDL](../programs/agus-receipts/idl.json), [publisher](../services/settlement/publish-receipts.mjs), [deployment and interactions](devnet-evidence.md) |
| Solana Attestation Service | [Issuance](../services/attestation/issue.mjs), [verification](../services/attestation/receipt.mjs), [SAS evidence](devnet-evidence.md#solana-attestation-service) |
| Pollar | [Wallet SDK adapter](../apps/web/src/campaign-wallet.mjs), [funding routes](../services/control-plane/src/campaign-routes.mjs), [integration and acceptance procedure](final-hackathon-sprint.md#pollar-and-exact-campaign-funding) |
| Campaigns and settlement | [Campaign service](../services/control-plane/src/campaigns.mjs), [escrow](../services/control-plane/src/campaign-escrow.mjs), [settlement guide](../services/settlement/README.md), [control-plane API](../services/control-plane/API.md) |
| Developer SDK, CLI and MCP | [SDK and generated API contract](../packages/developer-client/), [CLI and MCP entry point](../packages/developer-client/src/cli.mjs), [local lab MCP setup](mobile-test/DEMO.md#mcp-registration) |

[Architecture](../ARCHITECTURE.md) · [Security model](../SECURITY.md) · [Deployment runbook](../DEPLOYMENT.md)

## Local setup

Install Node.js 24 and run these commands from the repository root.

```bash
npm ci
npm test
```

- Follow the [web and control-plane setup](../apps/web/README.md) to run the landing page and developer console locally. The [provider runner guide](../services/provider-runner/README.md) covers the separate device host.
- Follow the [Android setup](../apps/android/README.md) for JDK 21, Android API 35 and Build Tools 35.0.0. The [dedicated Android lab](mobile-test/README.md) documents the emulator, Fake Wallet and disposable validator.
- Follow the [integrated build and verification guide](final-hackathon-sprint.md#build-and-verify-the-integrated-revision) for service-level tests and the Solana program build.

## External agent setup

Set `AGUS_API_URL` to the control-plane origin and `AGUS_API_TOKEN_FILE` to a private file outside the repository. Use `node packages/developer-client/src/cli.mjs login <email>` to store a session. Pass any password through the local prompt or the existing `AGUS_API_PASSWORD` input.

For an MCP client, set its command to `node` and pass the absolute path to `packages/developer-client/src/cli.mjs` followed by `mcp`. Give the process the same API origin and token-file environment variables. The client communicates with the local process over stdio, and the process calls the authorized control plane. See the [developer client entry point](../packages/developer-client/src/cli.mjs) and [separate Android lab command reference](mobile-test/DEMO.md).

## Acceptance and evidence

| Scope | Reproduction or record |
| --- | --- |
| Campaign funding, payout and refund | [Integration test](../services/control-plane/test/campaign-localnet.integration.mjs), [Devnet results](devnet-evidence.md) |
| Rust program behavior | [LiteSVM acceptance](../services/settlement/agus-receipts.svm.mjs), [finalized program interactions](devnet-evidence.md#campaigns-and-execution-receipts) |
| Native wallet authorization | [Android acceptance workflow](../.github/workflows/android-wallet-acceptance.yml), [successful Fake Wallet run](https://github.com/omnmlr/agus-ai/actions/runs/46226028385) |
| Android work-profile setup | [Onboarding workflow](../.github/workflows/mobile-phone-onboarding.yml), [attended physical acceptance checklist](physical-seeker-acceptance.md) |
| Signed APK | [GitHub release and build provenance](public-hackathon-release.md#android-release) |

## History and research

- [Historical development archive](history/README.md) for original implementation reports, verification records and design material.
- [Research dossier and source index](research/README.md) for long-term product vision, commercial research and prior engineering proposals.
- [Scaffold licensing and attribution](../apps/android/TEMPLATE.md#license-and-attribution).
