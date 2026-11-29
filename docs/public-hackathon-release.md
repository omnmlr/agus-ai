# AGUS AI public hackathon release

| Surface | Release status |
| --- | --- |
| Website and console | The [landing page](https://agusai.grindcity.app) and [developer console](https://agusai.grindcity.app/console.html) are public. Neon deployment 11 completed with existing authentication bindings and the reviewed public-demo workload configuration. |
| Android | The signed APK is published. Fake Wallet acceptance passed. Attended physical Seeker execution remains unverified. |
| Solana Devnet | The Rust receipt program is executable. Controlled acceptance recorded finalized funding, contributor payouts, a dispute award, a refund, campaign initialization, receipt registration and SAS attestations. See [transactions and provenance](devnet-evidence.md). |
| Hosted automatic settlement | Stockholm images are staged. Operator installation and live cutover remain pending. |
| Pollar | The payment SDK is implemented. The founder configured the test application's publishable key in the Stockholm runtime. Finalized hosted payment acceptance remains pending. |

## Android release

- [Published release](https://github.com/omnmlr/agus-ai/releases/tag/v0.5.0-hackathon) and [signed APK](https://github.com/omnmlr/agus-ai/releases/download/v0.5.0-hackathon/AGUS-AI-Final.apk).
- Source revision [`2d87897d1b82e6c415f122cc5b4a7d21f10fff91`](https://github.com/omnmlr/agus-ai/commit/2d87897d1b82e6c415f122cc5b4a7d21f10fff91), [APK build run](https://github.com/omnmlr/agus-ai/actions/runs/46228650951) and [Fake Wallet acceptance run](https://github.com/omnmlr/agus-ai/actions/runs/46226028385).
- APK SHA-256 `7451dc25bad93735400f6cb8a23f236d6921b754a902ce9641c7785a4302fbf7`.
- The Companion was migrated into the official Solana Mobile Kotlin scaffold during the hackathon. See the [pinned upstream template and migration details](../apps/android/TEMPLATE.md).
- The Companion requires Android 9 or newer for ordinary app functionality. Isolated execution on a physical phone requires Android 15 or later, ARM64 and supported managed work profiles. The documented emulator path is separate. See the [physical acceptance checklist](physical-seeker-acceptance.md).

The reviewed public demo is unpaid. All blockchain payment evidence here uses Devnet test funds. For reproducible builds and operator procedures, see the [integrated verification guide](final-hackathon-sprint.md), [deployment runbook](../DEPLOYMENT.md) and [historical public activation procedure](history/public-demo-activation.md).
