# AGUS AI

AGUS AI helps Solana application teams pay qualified contributors to run reviewed Android tests and return verifiable results. Developers upload a build, define test requirements and fund a campaign with Devnet USDC. Contributors use the native AGUS Companion to qualify a device, accept scoped work, run the reviewed APK in a managed Android work profile and receive approved compensation directly in their verified Solana wallet.

[Live AGUS website](https://agusai.grindcity.app/) · [Hackathon release, evidence and setup](docs/final-hackathon-sprint.md)

## Architecture

- **Developer console.** Creates projects and coverage campaigns, calculates the prize pool and assignment rewards in exact token units, prepares a quote-bound funding transaction, and shows review, payout and refund state.
- **Native Android Companion.** Uses the official Solana Mobile `kotlin-compose-minimal` scaffold, Kotlin and Java. Mobile Wallet Adapter handles Devnet wallet authorization and message signing. The runtime checks the reviewed APK and requires consent, an emergency stop and verified cleanup. [Template provenance](apps/android/TEMPLATE.md)
- **Control plane and settlement.** The existing deployment uses persistent Postgres, signed runtime evidence, a pinned Devnet USDC mint and finalized funding and payout reconciliation. [Architecture](ARCHITECTURE.md) · [Devnet and SAS evidence](docs/phase-2-3/evidence/devnet-2026-11-28/README.md)
- **AGUS receipt program.** Anchor Rust stores immutable campaign, APK and execution evidence commitments and prevents duplicate entitlements. The operator client reads funded campaigns and verified receipts from the control plane. The program is deployed on Devnet at `77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV`. The funded acceptance run registered an on-chain campaign and a verified receipt. [Rust source](programs/agus-receipts/src/lib.rs) · [IDL](programs/agus-receipts/idl.json) · [Integration client](services/settlement/publish-receipts.mjs) · [Finalized deployment and interaction evidence](docs/final-sprint-devnet-evidence.json)
- **Pollar funding.** The optional Solana Devnet integration uses the verified developer’s external wallet to authorize the exact AGUS funding transaction. A live Pollar payment through this build still requires an approved Solana test application and finalized acceptance evidence. [Pollar setup](docs/final-hackathon-sprint.md#pollar-and-exact-campaign-funding)

Download the Android review APK from the [release workflow](https://github.com/omnmlr/agus-ai/actions/workflows/mobile-phone-onboarding.yml). Install the debug review APK only on a disposable emulator or test phone. The production APK is published at the [AGUS download endpoint](https://agusai.grindcity.app/downloads/agus.apk) after founder signing and activation. The attended ARM64 paid release requires physical acceptance.

## Start here

- [Android review build, physical acceptance and hackathon demonstration](docs/phase-2-3/companion-hackathon-review.md)
- [Verified Devnet test-USDC payouts and Solana Attestation Service evidence](docs/phase-2-3/evidence/devnet-2026-11-28/README.md)

- [Research dossier: market, Solana opportunity, economics and technical research](docs/research/README.md) (proposed expanded product direction and evidence boundaries)

- [Public website and developer console handoff](docs/web-design/handoff.md)
- [Product requirements](PRD.md) and [frontend integration](FRONTEND_CONTRACT.md)
- [Architecture](ARCHITECTURE.md), [security](SECURITY.md) and [implementation ledger](PROGRESS.md)
- [Deployment](DEPLOYMENT.md) and [demo](DEMO.md)
- [Historical device and chain evidence](docs/mobile-test/DEMO.md) and [migration history](docs/migration/UPSTREAM.md)

Use the [frontend contract](FRONTEND_CONTRACT.md) to run the reference portal against the local control plane. The [runner guide](services/provider-runner/README.md) gives the separate device-host setup. [Managed deployment](DEPLOYMENT.md) lists the scoped secret bindings needed for the HTTPS origin.

## Connect external agents

Set `AGUS_API_URL` to the control-plane origin and `AGUS_API_TOKEN_FILE` to a private file outside the repository. The CLI can create it from a disposable account using `AGUS_API_PASSWORD` from a local secret store or masked prompt. The token stays out of command output. From the repository root, run `node packages/developer-client/src/cli.mjs login <email>` and unset the password input after sign-in.

Configure a stdio client with command `node`, arguments `[/absolute/path/to/agus-ai/packages/developer-client/src/cli.mjs, mcp]`, and the same `AGUS_API_URL` and `AGUS_API_TOKEN_FILE` environment variables. It can discover devices, queue and inspect runs, request a private device with owner review, send scenario-scoped agent actions, and request stop. Use `node packages/developer-client/src/cli.mjs --help` for the CLI equivalents.

For Codex, register the local process with the private token file path.

```sh
codex mcp add agus --env "AGUS_API_URL=$AGUS_API_URL" --env "AGUS_API_TOKEN_FILE=$AGUS_API_TOKEN_FILE" -- \
  node /absolute/path/to/agus-ai/packages/developer-client/src/cli.mjs mcp
```

In Claude Code or Gemini CLI, add an `agus` entry under `mcpServers` in the client configuration. Replace the example paths with absolute local paths.

```json
{
  "mcpServers": {
    "agus": {
      "command": "node",
      "args": ["/absolute/path/to/agus-ai/packages/developer-client/src/cli.mjs", "mcp"],
      "env": {
        "AGUS_API_URL": "https://agusai.grindcity.app",
        "AGUS_API_TOKEN_FILE": "/absolute/private/path/agus-token"
      }
    }
  }
}
```

The MCP process uses local stdio. Its HTTPS requests go to the configured control plane. The [typed SDK and OpenAPI contract](packages/developer-client) support the same scoped API from code. The [dedicated local lab](docs/mobile-test/DEMO.md#mcp-registration) offers a separate stdio server for local scenario reproduction and evidence.

## Local mobile-test suite

Use Node 24.

```sh
npm ci
npm test
npm run mobile-test -- --help
```

The local scenario pack uses a dedicated Android AVD or test handset, an official Fake Wallet APK and a disposable Solana validator. [Android lab instructions](docs/mobile-test/DEMO.md)

The previous financial application is maintained independently at `omnmlr/hackaholics-financial-agent`. Its signed Android release is this platform's first external test target.

The [Phase 2 and 3 local preview handoff](docs/phase-2-3/handoff.md) links the functionality matrix, audit results, and independent verification assignment.
