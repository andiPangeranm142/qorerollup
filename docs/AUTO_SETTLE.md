# Auto-settle — schedule and run evidence

`scripts/auto-settle.ts` settles rollup batches without an operator: each run ingests fresh L1 deposits, enqueues one 1-uqor sequencer self-transfer if the mempool is empty, opens an EVM window if needed, and settles at most ONE batch — then verifies on-chain that batchCount rose by exactly one and the receipt succeeded. If there is nothing to settle it exits quietly (code 0, no transaction sent).

## Schedule

Every 6 hours since 18 Nov 2026 18:19 WIB (00:19, 06:19, 12:19, 18:19 WIB), as a scheduled job. The job runs the script from the persistent checkout (never a fresh clone — the script relies on on-disk state files that are not all committed) and appends its output to the run log. The job runs until the fest winners are announced (16 Dec 2026).

## Runs on record

These are the runs whose outputs are recorded in the run log. Most runs correctly do nothing — a new deposit is the only thing that triggers a settle, and none arrived between 18 and 26 Nov.

| Run (WIB) | batchCount | Watchtower | Outcome |
| --- | --- | --- | --- |
| 18 Nov 2026 18:19 | 8 | 8/8 | Nothing to settle |
| 19 Nov 2026 00:19 | 8 | 8/8 | Nothing to settle |
| 22 Nov 2026 06:20 | 8 | 8/8 | Nothing to settle |
| 23 Nov 2026 18:20 | 8 | 8/8 | Nothing to settle |
| 25 Nov 2026 06:21 | 8 | 8/8 | Nothing to settle |
| 26 Nov 2026 12:21 | 8 | 8/8 | Nothing to settle |
| 26 Nov 2026 19:55 | 8 → 9 | 9/9 after | **Batch #8 settled** (manual run, operator-triggered — see below) |
| 27 Nov 2026 00:20 | 9 | 9/9 (run #475) | Nothing to settle |
| 29 Nov 2026 00:19 | 9 | 9/9 (run #584) | Nothing to settle (scheduled run) |
| 29 Nov 2026 00:56 | 9 → 10 | 10/10 after | **Batch #9 settled** (manual run, operator-triggered — same as batch #8) |
| 1 Dec 2026 12:19 | 10 → 11 | 11/11 after | **Batch #10 settled** (scheduled run — first scheduler-settled batch) |

The first live settle was the 26 Nov 19:55 run: a 0.05 QOR deposit from `0xD836…bedb30` (tx `0x242fe55477222c732e7aa36c45fb3492165ef0dd66484a9eda35a3fca74977ad`, block 10789217) was credited and settled as batch #8 — settle tx `0x5564b5cbd9db9d0640c5c0e3eac20910bdfab9ed28e57597620d66590499ce96`, Cosmos tx `1FC71F138E2489B58BF582230F35428D66EC05D6E6970AE82DB3EFE015A5D005`, block 10789431, ML-DSA-87 signature 4,627 bytes. Every scheduled run before it correctly found nothing to settle.

Batch #9 settled the same way, 29 Nov 00:56 WIB: a 0.05 QOR deposit from `0xD836…bedb30` (tx `0xcc6dc4d223b11d85ec3651aae139170402332d15c06f41310e4504136553fded`, block 10923096) was credited and settled — settle tx `0xcc046c678ab9fb35d341aa167c3f3c5516912dcbbe96d7a0f9e1048858d2e449`, Cosmos tx `BB1851CA80F0217733A8600BD9066E7C900A9B96023CE92B0A4FB08F78A30136`, block 10923275, new state root `0xdb096255…afd74`, ML-DSA-87 signature 4,627 bytes. The scheduled run 37 minutes earlier (00:19, run #584) found batchCount still 9 with nothing pending and exited quietly — so batch #9 was settled by a manual operator run of the script, not by the scheduler.

Batch #10 is the first batch settled by a scheduled run, 1 Dec 12:19 WIB: a 0.05 QOR deposit from `0xD836…bedb30` (tx `0xd36d7ab6b33a236afa3f1630dca136430fec258e3affe90699fae417c1a539dd`, block 11064658) was credited and settled — settle tx `0x84742009177a528af828d8323d95166af2cd1ebab9cb9d4e757043861b7fdee5`, Cosmos tx `6AF476DCA99CA09DBC7FCE90827302A341BBFB8AEE31AF901A57F28DEAE8667E`, block 11069969, new state root `0xc392f01b…63b917`, ML-DSA-87 signature. The scheduled 12:19 run found the pending deposit and settled it with no operator involved; the run log records the settle and its on-chain verification (batchCount 10 → 11, receipt success). This resolves the caveat that stood until now: the first batch settled via a scheduled cron firing is batch #10. Batches #8 and #9 were manual runs; batch #10 is the first scheduler-settled batch. Note the naming: the `auto-settle` step in `deployments/usage.json` records which script ran, not what triggered it.

## Where to verify

- This file's table: run times and outcomes above.
- `deployments/usage.json`: the `auto-settle` steps for the 26 Nov settle (batchId 8, tx, block) and the 29 Nov settle (batchId 9, tx, block).
- `deployments/batches/batch-8.json` and `batch-9.json`: the settled batches themselves.
- `deployments/watchtower-log.json`: the watchtower re-verifies every batch after each run (11/11 OK as of 1 Dec 2026 — see `deployments/watchtower-status.json` for the live status).
- `scripts/auto-settle.ts`: the script itself — testnet-only guard, one-batch-per-run cap, on-chain verification before it reports success.
