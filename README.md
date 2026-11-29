# AGUS AI

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/assets/brand-symbol-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="apps/web/public/assets/brand-symbol-light.png">
  <img alt="AGUS orbital mascot" src="apps/web/public/assets/brand-symbol-light.png" width="72">
</picture>

**I wanted to test an application. I ended up building an infrastructure for testing applications.**

[Live Website](https://agusai.grindcity.app) · [Developer Console](https://agusai.grindcity.app/console.html) · [Download Android App](https://github.com/omnmlr/agus-ai/releases/download/v0.5.0-hackathon/AGUS-AI-Final.apk)

**Explore the repository**

[Research dossier](docs/research/README.md) · [Product vision](VISION.md) · [Devnet evidence](docs/devnet-evidence.md) · [Code and setup guide](docs/README.md)

## How it started

Before this hackathon, I was building an AI-powered financial agent on Solana. I wanted to create an assistant capable of understanding a user's finances, managing multiple wallets, automating repetitive financial operations and executing authorized transactions through natural conversations.

While building it, I ran into a problem I hadn't anticipated.

I needed to test how my application behaved across different Android devices, wallets and environments. I particularly wanted to test on a Solana Seeker, but I didn't own one.

I could write automated tests, run emulators and inspect transaction logs. However, none of those completely answered the question I cared about: would my application actually behave as intended on another person's phone?

I started wondering how many other developers faced the same problem. More importantly, I wondered whether the devices people already owned could become part of the solution.

That question became the foundation of AGUS AI.

## What I'm building

I'm building an infrastructure that connects developers and AI companies with real devices and human contributors.

I want a developer to be able to upload an application, describe what needs to be tested, specify the requirements, fund a campaign and receive verifiable results without having to personally own every device they need to test on.

On the other side, I want someone with a compatible smartphone to be able to discover these opportunities, contribute their time or device capabilities and earn compensation for valuable work.

I don't want developers to pay for unreliable results, and I don't want contributors to depend entirely on a company's willingness to pay them. This is where I believe Solana becomes particularly valuable.

## How I designed the platform

I built AGUS around two different experiences because developers and contributors have fundamentally different needs.

For developers, I built a web-based console where they can manage projects, define campaign requirements, configure compensation, review submitted work and inspect execution evidence. I want commissioning a testing campaign to eventually become as straightforward as purchasing any other developer service.

For contributors, I built a native Android application. I want people to be able to register their devices, discover compatible opportunities, understand what a task requires, complete authorized work and track what they've earned.

I also built a dedicated landing page to introduce the product, explain the underlying idea and give both developers and prospective contributors a place to get started.

- [Explore my landing page](https://agusai.grindcity.app)
- [Open my developer console](https://agusai.grindcity.app/console.html)
- [Download my Android application](https://github.com/omnmlr/agus-ai/releases/download/v0.5.0-hackathon/AGUS-AI-Final.apk)

These experiences represent the foundation of the platform I intend to build. There is still considerable work to do before interacting with AGUS feels as intuitive and effortless as I envision.

### The live site and console

[![AGUS AI public landing page](docs/screenshots/live-landing.jpg)](https://agusai.grindcity.app)

[![AGUS AI developer console sign-in screen](docs/screenshots/live-console-sign-in.jpg)](https://agusai.grindcity.app/console.html)

```mermaid
flowchart TB
    developer["Developer · Web console"]
    agus["AGUS · Campaigns and verification"]
    contributor["Contributor · Android Companion"]
    solana["Solana Devnet · USDC, receipts and SAS"]
    developer -->|"Defines campaign"| agus
    agus -->|"Offers scoped work"| contributor
    contributor -->|"Returns signed evidence"| agus
    developer -->|"Authorizes funding"| solana
    agus -->|"Reconciles transfers and publishes receipts"| solana
    solana -->|"Compensates verified wallet"| contributor
```

## Why I chose Solana

I wanted blockchain technology to serve a meaningful purpose in AGUS rather than simply being an integration added for a hackathon.

I use Solana for campaign funding, contributor compensation and independently verifiable execution records.

During this hackathon, I built and deployed a custom Rust program that records campaign commitments and verified execution receipts on-chain. I also integrated the Solana Attestation Service, Mobile Wallet Adapter and Pollar's payment SDK.

I've successfully demonstrated Devnet campaign funding, automatic contributor payouts, partial dispute compensation, refunds and on-chain attestations through controlled acceptance tests.

**My deployed Solana program:**

`77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV`

[Inspect on Solana Explorer](https://explorer.solana.com/address/77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV?cluster=devnet)

[View finalized Devnet transactions](docs/devnet-evidence.md) · [Check release and acceptance status](docs/public-hackathon-release.md)

## What I've built so far

- A public-facing landing page introducing AGUS and its intended ecosystem.
- A developer console for creating projects, defining requirements and configuring testing campaigns.
- A native Android application built with Kotlin and Java, migrated into the official Solana Mobile scaffold.
- An isolated workload execution environment using Android managed work profiles.
- Contributor qualification, device registration and earnings infrastructure.
- A settlement engine with funding verification, payout reconciliation and duplicate-payment protection.
- A custom Solana program written in Rust.
- A developer SDK, CLI and MCP interface for external AI agents.
- A Pollar funding integration, which still requires live payment acceptance.

I've included the implementation, automated tests and technical evidence throughout this repository.

## Beyond application testing

Application testing is where I'm starting, but it isn't where I intend to stop.

As AI agents become increasingly capable of interacting with software, I believe there will be a growing need for realistic environments in which they can be trained, evaluated and independently verified.

I want AGUS to eventually provide those environments through a distributed network of devices and human contributors.

I imagine developers commissioning usability studies, AI companies evaluating agents across real-world environments, and individuals earning from contributing to the development of better technology.

I've documented much of this broader vision in my [research dossier](docs/research/README.md).

## A personal note

I built this hackathon submission solo over the course of three days.

There were moments when I genuinely considered giving up. I spent hours resolving infrastructure problems, authentication failures, Android compatibility issues and deployment blockers, sometimes at the expense of improving the actual experience of using the product.

The application hasn't reached the level of functionality, design or polish I would personally consider satisfactory. Some of the integrations and physical execution flows still require further validation.

I'm aware of those shortcomings, and I intend to address them.

Despite everything, I find myself more convinced of the potential behind AGUS than when I started building it.

This is not just a hackathon submission to me. Winning would be an incredible milestone, but losing wouldn't change my intention to continue building.

I want to turn AGUS into something people genuinely use, something developers are willing to pay for, and something that creates meaningful earning opportunities for contributors.

What I've built here is the beginning of that ambition.

## Getting started

I've made the source code, implementation guides and verification evidence available for anyone interested in exploring the project.

| Resource | Location |
|---|---|
| Documentation index | [Implementation, setup and evidence](docs/README.md) |
| Landing page | [AGUS AI](https://agusai.grindcity.app) |
| Developer console | [Open console](https://agusai.grindcity.app/console.html) |
| Signed Android APK | [Download](https://github.com/omnmlr/agus-ai/releases/download/v0.5.0-hackathon/AGUS-AI-Final.apk) |
| Android application | `apps/android/` |
| Web application | `apps/web/` |
| Solana Rust program | `programs/agus-receipts/` |
| Backend infrastructure | `services/` |
| Developer SDK and tooling | `packages/` |
| Technical architecture | [Architecture](ARCHITECTURE.md) |
| Security model | [Security](SECURITY.md) |
| Devnet verification | [Technical evidence](docs/final-hackathon-sprint.md) |
| Long-term vision | [Research and roadmap](docs/research/README.md) |

To explore the local testing infrastructure, I recommend Node.js 24:

```bash
npm ci
npm test
npm run mobile-test -- --help
```

For the mobile-test command reference and environment setup, see the [local Android lab](docs/mobile-test/DEMO.md).

For now, all blockchain payments use Solana Devnet test funds.

I've verified several individual components through controlled tests, including wallet authorization, campaign funding, settlement and execution attestations. However, hosted automatic compensation, live Pollar payments and attended physical execution still require further acceptance before I would consider them production-ready.

---

**AGUS AI is a work in progress, but it is a work I intend to finish.**
