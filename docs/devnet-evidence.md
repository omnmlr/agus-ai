# Solana Devnet evidence

[AGUS receipt program `77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV`](https://explorer.solana.com/address/77G4CozaFaWCkbsXdKJon4W7VKae4JrYFrvafoPvhSyV?cluster=devnet) · [Rust source](../programs/agus-receipts/src/lib.rs) · [IDL](../programs/agus-receipts/idl.json)

All transactions below were checked against public Devnet RPC for successful finalized status. The controlled acceptance runs used Devnet test funds. Hosted automatic settlement, live Pollar acceptance and attended physical execution have their own [release status](public-hackathon-release.md).

## Campaigns and execution receipts

| Action | Solana Explorer | Finalized slot |
| --- | --- | --- |
| Deploy AGUS receipt program | [Transaction](https://explorer.solana.com/tx/GDcGxZrR81uaUTS6dfNsvzotFS8deh6GoewEmz2bwKTKt6iNbFkijzX16G7bCyWkumApKdfbNYQcvPVjACMd2bj?cluster=devnet) | 527,472,927 |
| Initialize campaign | [Transaction](https://explorer.solana.com/tx/2cYDsGpdUXk1v5hFYsWQsiwVHxCs7MqUauWA68HoV3qhWBqVR6ShMjkA9QAyrTA3EjGdWntEk5ju6P9zpHhjwxjs?cluster=devnet) | 527,474,604 |
| Register execution receipt | [Transaction](https://explorer.solana.com/tx/3CUT4ptrxWCbofJMwzczj6A4PJZQiCEn89zd7jSvkbZms7N8VQfsVDyyoRwdQPxaUUgVqJ8kZG2ezsv1MFp3Fmau?cluster=devnet) | 527,474,612 |
| Fund campaign with 1.7 USDC | [Transaction](https://explorer.solana.com/tx/3B6BYG6BrtNPXnGaJRxfaDQpVZRspVvAvz3YUQvgVPMb5P9qyqHyMbjtG1JQZ9mYhm1yqhKbbZisrECZ1WpqUZ48?cluster=devnet) | 527,473,024 |
| Pay contributor 0.7 USDC | [Transaction](https://explorer.solana.com/tx/1Q3poATHN5rmR8qZaZWWjiCr1qZyc9N8VjkMLS2LpXDiXXysTmxSsYYpXXw4pgEQG4qrwJxWb8DWo6LUFWVYwWk?cluster=devnet) | 527,473,569 |
| Award 0.2 USDC after dispute | [Transaction](https://explorer.solana.com/tx/ZebdWVyEgdVQFTuv343ARgyhsHtvQWkiLP6bkfH5z833vGffhAQkMvHC9XvnUYWpRmSooqH9kqvoyeMYJEKYYHu?cluster=devnet) | 527,473,578 |
| Refund remaining 0.8 USDC | [Transaction](https://explorer.solana.com/tx/4x2TcN2ceuHwn9scEwgT7hAGaEuGqEmc2SRdCsB5Dg3gdUKXkQ2CaWesfSMkpprS7fdch2w7mNkACfLqVFReHdp8?cluster=devnet) | 527,473,588 |

See the [final sprint evidence JSON](final-sprint-devnet-evidence.json), [receipt program guide](final-hackathon-sprint.md#devnet-receipt-program) and [earlier funded acceptance with independent balance reconciliation](phase-2-3/evidence/devnet-2026-11-28/README.md#task-1--funded-campaign-acceptance).

## Solana Attestation Service

| Action | Solana Explorer | Finalized slot |
| --- | --- | --- |
| Create SAS credential | [Transaction](https://explorer.solana.com/tx/W2KdhjytCJYkhcZYwi9Pj2eZXTekeQMPyw44RkFtFCTKJSKteXrN5hgyJSkqmMEpLAoRPmTKsdtaHNXQoohGgzF?cluster=devnet) | 527,140,100 |
| Create execution schema | [Transaction](https://explorer.solana.com/tx/MgiQdLCp4WPUhAqdNuHkMdn9BDDZcyQgt32tfUrizqjAotJgcKcUQEXbKvESQQrFh5YQndk1Rf7KnAUE2TUKBhA?cluster=devnet) | 527,143,021 |
| Issue execution attestation | [Transaction](https://explorer.solana.com/tx/2QbXjrHnXC5roGQtNxPrHcU9tM3P6niwXfdb46ghv68ntMVNnCHzNiEufdaFFbNi6gV35B4pBRSoS8duUNBTP299?cluster=devnet) | 527,148,221 |

See the [SAS evidence JSON](phase-2-3/evidence/devnet-2026-11-28/sas-attestation.json) and the [signed receipt verification procedure](phase-2-3/evidence/devnet-2026-11-28/README.md#task-2--solana-attestation-service).
