# Outsider Test — Result

**Status: COMPLETE — 2 December 2026.**
**Tester:** Maskur, a friend of the project owner, outside the project team.
He ran the test together with his own personal agent ("kowi") from his phone;
the wallet and keys are his own, he directed every step, and the project team
(forza) touched nothing. The agent-assisted method is recorded here honestly:
working through a personal agent is the same as the project owner building
with forza, and the fest allows AI/agent use (dedicated AI Agents category
and Best AI-Native Build award).

**Transparency note:** the 100 QOR faucet claim for the tester's fresh address
was made by the project owner using a spare Google account (the tester only
had a phone and the faucet needs a Google sign-in). The deposit itself was
signed by the tester's own key. One claim, one fresh address, no faucet
limit exceeded.

## The run

| Step | Evidence |
| --- | --- |
| Deposit 0.05 QOR | EVM tx `0x9e69d2854066e3fdfbd171ab53a1452452d61d7854c75db34be235103745f6f7`, Cosmos `EA9D0A5AD02CD08A234563A263C2ACB0CD8DFC07B5E41813212AAFE4A04CEEB5`, block 11131355, from fresh wallet `0xFDfa7e53039Ca7a69573c58DAb6fCfebAb104765` |
| Settle (batch #11) | Scheduled 18:19 WIB auto-settle run, hands-off. EVM tx `0x38e33ff968b1cf9cb8a973de4a72b8ad94df12d59dbb9bc5f0c8be29efba0738`, Cosmos `67B76D2D5F5617648A6FC2433275F7B8FCD79BB3023F62333107BC0E7071BD8D`, block 11144111. First attempt failed on a testnet RPC error; batchCount re-checked (still 11), retried after 2 minutes, succeeded. No double-settle. |
| Withdraw 0.05 QOR | Merkle-proof withdrawal against batch #11 state root, no sequencer involvement. EVM tx `0x75f9a98c0ff03cbef6c87810c07fd12c3af375fc7038961d00cf57883359d68e`, Cosmos `BBBBC8C76E61349E2750520CA7D9E4A1693FE2B1B1FC85B3F6ED5D03F7622FC8`, block 11145184. `withdrawnAmount` for the tester is 50,000 uqor. |

## Final state (verified on-chain by forza, independent of the tester's agent)

- batchCount: **12** (batches #0–#11)
- totalDeposited: **0.80 QOR**, totalWithdrawn: **0.75 QOR**, contract balance: **0.05 QOR** (solvent)
- Full deposit → batch → settle → withdraw cycles: **9**
- The tester's deposit is recorded in `deployments/deposits.json` (status
  settled, creditedInBatch 11) and the withdrawal in `deployments/usage.json`
  (`merkle-withdraw`, `outsider: true`) and `deployments/merkle-withdraw.json`.

## Screenshots

The tester shared screenshots of his chat with his agent (deposit/batch
status, wallet and faucet, monitoring schedule). Published here with his
consent (given via the project owner, 3 December 2026). On-chain evidence
above is primary; the screenshots are the human story.

- [`docs/outsider-test/01-deposit-waiting.jpg`](outsider-test/01-deposit-waiting.jpg) —
  kowi reports the 0.05 QOR deposit is in flight, batch not settled yet:
  last settled batch #10, watcher at block 11129661 vs the deposit at
  block 11131355.
- [`docs/outsider-test/02-wallet-two-addresses.jpg`](outsider-test/02-wallet-two-addresses.jpg) —
  one mnemonic, two addresses: Cosmos
  `qor1lha8u5crnjn6d9tnckx6km70aw43q3m9y2g46n`, EVM
  `0xFDfa7e53039Ca7a69573c58DAb6fCfebAb104765`; the EVM address is the one
  used for the faucet and the deposit. No mnemonic or key is shown.
- [`docs/outsider-test/03-monitoring-schedule.jpg`](outsider-test/03-monitoring-schedule.jpg) —
  kowi's scheduled task "Pantau batch QoreRollup": checks every 30 minutes,
  reports the batch number when the deposit settles, stops by itself; next
  check ~13:55 WIB, deadline 3 December 06:59 WIB.
- [`docs/outsider-test/04-deposit-ingested.jpg`](outsider-test/04-deposit-ingested.jpg) —
  the deposit is now in `deposits.json` (status pending), watcher at block
  11133302; batch still #10, expected next batch #11.
