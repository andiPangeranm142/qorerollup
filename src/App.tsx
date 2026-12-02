import { useEffect, useState } from "react";
import { createPublicClient, http } from "viem";

import {
  CONTRACT_ADDRESS,
  EVM_RPC_URL,
  EXPLORER_URL,
  GITHUB_REPO,
  PROJECT_PAGE,
  SEQUENCER_ADDRESS,
  TESTNET_CHAIN_ID,
  WATCHTOWER_STATUS_URL,
  explorerAddress,
  explorerBlock,
  explorerTx,
} from "./config.js";
import { EVIDENCE, type BatchSummary } from "./evidence.js";

/**
 * Minimal ABI for the read-only dashboard: the three cumulative counters,
 * the per-address deposit ledger, and the per-batch record.
 */
const ABI = [
  {
    type: "function",
    name: "batchCount",
    inputs: [],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "totalDeposited",
    inputs: [],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "totalWithdrawn",
    inputs: [],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "deposits",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getBatch",
    inputs: [{ name: "batchId", type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "stateRoot", type: "bytes32" },
          { name: "txDataCommitment", type: "bytes32" },
          { name: "encryptedDataHash", type: "bytes32" },
          { name: "timestamp", type: "uint256" },
          { name: "receiptHash", type: "bytes32" },
        ],
      },
    ],
    stateMutability: "view",
  },
] as const;

const DIANA = {
  id: TESTNET_CHAIN_ID,
  name: "QoreChain Diana Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC_URL] } },
} as const;

const client = createPublicClient({ chain: DIANA, transport: http(EVM_RPC_URL) });

/** 1 uqor = 10^12 wei; 1 QOR = 10^6 uqor. */
const WEI_PER_UQOR = 10n ** 12n;

function weiToQor(wei: bigint): string {
  const uqor = wei / WEI_PER_UQOR;
  return uqorToQor(uqor);
}

function uqorToQor(uqor: bigint | string): string {
  const v = typeof uqor === "string" ? BigInt(uqor) : uqor;
  const whole = v / 1_000_000n;
  const frac = v % 1_000_000n;
  const fracStr = frac.toString().padStart(6, "0").replace(/0+$/, "");
  return fracStr ? `${whole}.${fracStr}` : whole.toString();
}

function shorten(hash: string, head = 10, tail = 8): string {
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  });
}

function formatUnix(seconds: bigint): string {
  return new Date(Number(seconds) * 1000).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

type LiveBatch = {
  stateRoot: string;
  txDataCommitment: string;
  encryptedDataHash: string;
  timestamp: bigint;
  receiptHash: string;
};

type LiveState = {
  batchCount: bigint;
  totalDeposited: bigint;
  totalWithdrawn: bigint;
  deployerDeposit: bigint;
  batches: LiveBatch[];
} | null;

function useLiveChain(): { live: LiveState; status: "loading" | "live" | "fallback" } {
  const [live, setLive] = useState<LiveState>(null);
  const [status, setStatus] = useState<"loading" | "live" | "fallback">("loading");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [batchCount, totalDeposited, totalWithdrawn, deployerDeposit] = await Promise.all([
          client.readContract({ address: CONTRACT_ADDRESS, abi: ABI, functionName: "batchCount" }),
          client.readContract({ address: CONTRACT_ADDRESS, abi: ABI, functionName: "totalDeposited" }),
          client.readContract({ address: CONTRACT_ADDRESS, abi: ABI, functionName: "totalWithdrawn" }),
          client.readContract({
            address: CONTRACT_ADDRESS,
            abi: ABI,
            functionName: "deposits",
            args: [SEQUENCER_ADDRESS],
          }),
        ]);
        // viem decodes a struct return as an object with NAMED keys only —
        // tuple-index access (r[0]) is undefined.
        const batches = await Promise.all(
          Array.from({ length: Number(batchCount) }, async (_, i) => {
            const r = await client.readContract({
              address: CONTRACT_ADDRESS,
              abi: ABI,
              functionName: "getBatch",
              args: [BigInt(i)],
            });
            return {
              stateRoot: r.stateRoot,
              txDataCommitment: r.txDataCommitment,
              encryptedDataHash: r.encryptedDataHash,
              timestamp: r.timestamp,
              receiptHash: r.receiptHash,
            };
          }),
        );
        if (!cancelled) {
          setLive({ batchCount, totalDeposited, totalWithdrawn, deployerDeposit, batches });
          setStatus("live");
        }
      } catch {
        // The public RPC sends no CORS headers, so on a static host the
        // browser cannot read it directly — fall back to the verified
        // evidence file and say so.
        if (!cancelled) setStatus("fallback");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return { live, status };
}

/** Shape of deployments/watchtower-status.json, published after each
 * watchtower verification run (see scripts/watchtower-status.ts). */
type WatchtowerStatusFile = {
  lastRun: string;
  batchesVerified: number;
  totalBatches: number;
  depositsCreditedUqor: string;
  status: "ok" | "fail";
};

function useWatchtowerStatus(): {
  live: WatchtowerStatusFile | null;
  status: "loading" | "live" | "fallback";
} {
  const [live, setLive] = useState<WatchtowerStatusFile | null>(null);
  const [status, setStatus] = useState<"loading" | "live" | "fallback">("loading");

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    (async () => {
      try {
        const res = await fetch(WATCHTOWER_STATUS_URL, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as Partial<WatchtowerStatusFile>;
        if (
          typeof data.lastRun !== "string" ||
          typeof data.batchesVerified !== "number" ||
          typeof data.totalBatches !== "number" ||
          (data.status !== "ok" && data.status !== "fail")
        ) {
          throw new Error("unexpected shape");
        }
        if (!cancelled) {
          setLive({
            lastRun: data.lastRun,
            batchesVerified: data.batchesVerified,
            totalBatches: data.totalBatches,
            depositsCreditedUqor:
              typeof data.depositsCreditedUqor === "string" ? data.depositsCreditedUqor : "0",
            status: data.status,
          });
          setStatus("live");
        }
      } catch {
        // The status file is published on main after each verification
        // run; until it exists (or if the fetch fails) fall back to the
        // verified evidence file and say so. Never crash the page.
        if (!cancelled) setStatus("fallback");
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  return { live, status };
}

function HashLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a className="hash" href={explorerTx(hash)} target="_blank" rel="noreferrer" title={hash}>
      {label ?? shorten(hash)}
    </a>
  );
}

function BatchCard({ batch, liveBatch }: { batch: BatchSummary; liveBatch?: LiveBatch }) {
  const matches =
    liveBatch === undefined
      ? null
      : liveBatch.stateRoot.toLowerCase() === batch.stateRoot.toLowerCase() &&
        liveBatch.receiptHash.toLowerCase() === batch.receiptHash.toLowerCase();
  return (
    <article className="batch-card" data-testid={`batch-${batch.batchId}`}>
      <header>
        <h3>Batch #{batch.batchId}</h3>
        <span className="pill">
          {batch.txCount} tx{batch.txCount === 1 ? "" : "s"}
        </span>
        {matches === true && <span className="pill ok">✓ matches on-chain getBatch</span>}
        {matches === false && <span className="pill bad">✗ differs from on-chain getBatch</span>}
      </header>
      <dl>
        <div>
          <dt>State root</dt>
          <dd className="mono">{batch.stateRoot}</dd>
        </div>
        <div>
          <dt>Tx-data commitment</dt>
          <dd className="mono">{batch.txDataCommitment}</dd>
        </div>
        <div>
          <dt>Encrypted-data hash (ML-KEM-1024)</dt>
          <dd className="mono">{batch.encryptedDataHash}</dd>
        </div>
        <div>
          <dt>Receipt hash</dt>
          <dd className="mono">{batch.receiptHash}</dd>
        </div>
        <div>
          <dt>Signed digest</dt>
          <dd className="mono">{batch.digest}</dd>
        </div>
        <div>
          <dt>ML-DSA-87 signature</dt>
          <dd>{batch.signatureBytes.toLocaleString("en-US")} bytes, verified on-chain via pqcVerify</dd>
        </div>
        <div>
          <dt>Encrypted payload</dt>
          <dd>
            {batch.kemCiphertextBytes.toLocaleString("en-US")}-byte ML-KEM-1024 ciphertext +{" "}
            {batch.sealedBlobBytes.toLocaleString("en-US")}-byte AES-256-GCM sealed blob
          </dd>
        </div>
        <div>
          <dt>Transactions</dt>
          <dd>
            <ul className="tx-list">
              {batch.txs.map((t, i) => (
                <li key={i} className="mono">
                  {shorten(t.from, 8, 6)} → {shorten(t.to, 8, 6)} ·{" "}
                  {Number(t.amountUqor).toLocaleString("en-US")} uqor ({uqorToQor(t.amountUqor)} QOR)
                  · nonce {t.nonce}
                </li>
              ))}
            </ul>
          </dd>
        </div>
        {batch.deposits.length > 0 && (
          <div>
            <dt>L1 deposits credited (auto-credit)</dt>
            <dd>
              <ul className="tx-list">
                {batch.deposits.map((d) => (
                  <li key={d.tx} className="mono">
                    +{Number(d.amountUqor).toLocaleString("en-US")} uqor ({uqorToQor(d.amountUqor)}{" "}
                    QOR) to {shorten(d.depositor, 8, 6)} · deposit tx{" "}
                    {/* Explorer links use the Cosmos hash, not the EVM hash. */}
                    <HashLink hash={d.cosmosTx ?? d.tx} label={`EVM ${shorten(d.tx)}`} /> · block{" "}
                    <a href={explorerBlock(d.block)} target="_blank" rel="noreferrer">
                      {d.block.toLocaleString("en-US")}
                    </a>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        <div>
          <dt>Settled</dt>
          <dd>
            {formatTime(batch.settledAt)}
            {liveBatch && <> · on-chain timestamp {formatUnix(liveBatch.timestamp)}</>}
          </dd>
        </div>
        <div>
          <dt>Submit tx</dt>
          <dd>
            <HashLink hash={batch.cosmosTx} label={`EVM ${shorten(batch.submitTx)}`} /> · block{" "}
            <a href={explorerBlock(batch.block)} target="_blank" rel="noreferrer">
              {batch.block.toLocaleString("en-US")}
            </a>
          </dd>
        </div>
        <div>
          <dt>Cosmos tx</dt>
          <dd>
            <HashLink hash={batch.cosmosTx} />
          </dd>
        </div>
      </dl>
    </article>
  );
}

export function App() {
  const { live, status } = useLiveChain();
  const { live: wtLive, status: wtStatus } = useWatchtowerStatus();
  const t = EVIDENCE.totals;
  const batchCount = live ? Number(live.batchCount) : t.batchCount;
  const lastBatchId = batchCount > 0 ? batchCount - 1 : null;
  const deposited = live ? weiToQor(live.totalDeposited) : uqorToQor(t.totalDepositedUqor);
  const withdrawn = live ? weiToQor(live.totalWithdrawn) : uqorToQor(t.totalWithdrawnUqor);
  const deployerDeposit = live
    ? weiToQor(live.deployerDeposit)
    : uqorToQor(t.deployerDepositUqor);
  // QOR actually held by the contract: deposited minus withdrawn.
  const contractBalance = live
    ? weiToQor(live.totalDeposited - live.totalWithdrawn)
    : uqorToQor(BigInt(t.totalDepositedUqor) - BigInt(t.totalWithdrawnUqor));
  const sourceLabel =
    status === "live"
      ? "Live — read from the Diana testnet just now"
      : status === "loading"
        ? "Reading the chain…"
        : "Live read unavailable from this host (no CORS on the public RPC) — showing the verified evidence file";

  const latest = EVIDENCE.watchtower.latest;
  const okCount = latest.results.filter((r) => r.ok).length;
  // The status box shows the LIVE run whenever the status fetch succeeds
  // and falls back to the bundled evidence run only when it fails — the
  // box used to always render the bundled run, so it stayed frozen at the
  // build-time run (18 Nov) even while the live line above it was fresh.
  const wtDisplay =
    wtStatus === "live" && wtLive
      ? {
          at: wtLive.lastRun,
          allOk: wtLive.status === "ok",
          verified: wtLive.batchesVerified,
          total: wtLive.totalBatches,
        }
      : {
          at: latest.at,
          allOk: latest.allOk,
          verified: okCount,
          total: latest.results.length,
        };
  const tamper = EVIDENCE.watchtower.tamperDemo;
  // Independent checks the tampered batch failed (8 in the v2 tamper demo:
  // file-vs-chain root, replayed root, leaves-recomputed root, all four
  // leaf proofs, decrypted payload).
  const tamperFailures = tamper?.results.find((r) => !r.ok)?.failures.length ?? 0;

  // Full cycle in true chronological order: every step carries a
  // timestamp, so the genesis cycle and the auto-credit cycle interleave
  // correctly (deposit 0.3 → seed → batches 0–2 → user withdrawal →
  // reverted attacks → deposit 0.1 → batch #3 → deployer withdrawal).
  type CycleStep =
    | { kind: "seed"; at: string }
    | { kind: "deposit"; at: string; deposit: (typeof EVIDENCE.cycle.deposits)[number] }
    | { kind: "settle"; at: string; batch: BatchSummary }
    | { kind: "withdraw"; at: string; withdrawal: (typeof EVIDENCE.cycle.withdrawals)[number] }
    | { kind: "revert"; at: string; revert: (typeof EVIDENCE.cycle.reverts)[number] }
    | { kind: "forged"; at: string };
  const cycleSteps: CycleStep[] = [
    ...(EVIDENCE.cycle.seed ? [{ kind: "seed" as const, at: EVIDENCE.cycle.seed.at }] : []),
    ...EVIDENCE.cycle.deposits.map((d) => ({ kind: "deposit" as const, at: d.at, deposit: d })),
    ...EVIDENCE.batches.map((b) => ({ kind: "settle" as const, at: b.settledAt, batch: b })),
    ...EVIDENCE.cycle.withdrawals.map((w) => ({
      kind: "withdraw" as const,
      at: w.at,
      withdrawal: w,
    })),
    ...EVIDENCE.cycle.reverts.map((r) => ({ kind: "revert" as const, at: r.at, revert: r })),
    { kind: "forged" as const, at: EVIDENCE.cycle.forged.at },
  ].sort((a, b) => a.at.localeCompare(b.at));
  // A deposit is auto-credited when some batch's deposits claim its tx.
  const isAutoCredited = (tx: string) =>
    EVIDENCE.batches.some((b) =>
      b.deposits.some((d) => d.tx.toLowerCase() === tx.toLowerCase()),
    );
  // The withdrawers so far: the deployer, the independent user
  // wallet (first Merkle withdrawal, batch #2), the outsider-simulation
  // wallet (batch #4, builder-run), and three fresh test accounts
  // (fresh1 batches #5, #9 and #10, fresh2 batch #6, fresh3 batch #7 —
  // all builder-run tests, NOT independent outsiders), plus the
  // independent outsider Maskur (batch #11 — a genuine outsider test,
  // run by the volunteer himself with his own agent).
  const USER_WALLET = "0x29cb5abd4309b5a83a6a66e95cbda1d88f060d4f";
  // The independent outsider tester (batch #11) — NOT a builder-run test.
  const MASKUR_WALLET = "0xfdfa7e53039ca7a69573c58dab6fcfebab104765";
  const withdrawerLabel = (account: string | null) => {
    if (!account) return "an unknown account";
    const a = account.toLowerCase();
    if (a === EVIDENCE.deployer.toLowerCase()) return "the deployer";
    if (a === USER_WALLET) return "the independent user wallet";
    if (a === MASKUR_WALLET) return "the independent outsider (Maskur — volunteer tester)";
    return "a fresh test account (builder-run test)";
  };

  // Auto-deposit path (live): the L1 deposit the watcher picked up and a
  // batch credited, the batch that settled it, and the rollup balance
  // change it caused — all derived from the generated evidence.
  const autoDeposit = EVIDENCE.cycle.deposits.find((d) => isAutoCredited(d.tx)) ?? null;
  const autoDepositNumber = autoDeposit
    ? EVIDENCE.cycle.deposits.findIndex(
        (d) => d.tx.toLowerCase() === autoDeposit.tx.toLowerCase(),
      ) + 1
    : null;
  const settlingBatch = autoDeposit
    ? (EVIDENCE.batches.find((b) =>
        b.deposits.some((d) => d.tx.toLowerCase() === autoDeposit.tx.toLowerCase()),
      ) ?? null)
    : null;
  const prevBatch = settlingBatch
    ? (EVIDENCE.batches.find((b) => b.batchId === settlingBatch.batchId - 1) ?? null)
    : null;
  const deployerLower = EVIDENCE.deployer.toLowerCase();
  const balanceBefore = prevBatch?.balancesAfter[deployerLower];
  const balanceAfter = settlingBatch?.balancesAfter[deployerLower];
  const creditedUqor = settlingBatch
    ? settlingBatch.deposits.reduce((s, d) => s + BigInt(d.amountUqor), 0n)
    : 0n;
  const sentUqor = settlingBatch
    ? settlingBatch.txs
        .filter((tx) => tx.from.toLowerCase() === deployerLower)
        .reduce((s, tx) => s + BigInt(tx.amountUqor), 0n)
    : 0n;
  const depositChecks = latest.depositChecks;
  const latestBatchResult = latest.results[latest.results.length - 1];

  return (
    <div className="page">
      <header className="hero">
        <p className="eyebrow">QoreChain Developer Fest · Protocol Builders · Diana testnet</p>
        <h1>QoreRollup</h1>
        <p className="lede">
          A minimal post-quantum rollup: an off-chain sequencer batches transactions, signs each
          batch with ML-DSA-87, and settles it on a contract that verifies the signature on-chain
          via the pqcVerify precompile. L1 deposits flow into rollup balances automatically via
          the deposit watcher. Batch payloads are sealed with ML-KEM-1024, withdrawals
          are proven with Merkle proofs against settled state roots — with no sequencer help —
          and a watchtower re-verifies every batch.
        </p>
        {/* Hardhat suite total, verified 17 Nov 2026 (contract + off-chain
            suites). Not in deployments/, so it is stated here, not derived. */}
        <p className="test-suite" data-testid="test-suite">
          ✓ 150 Hardhat tests passing · {t.batchCount} batches settled on the Diana testnet
        </p>
        <p className="test-suite" data-testid="auto-settle">
          ✓ Auto-settle active: a new batch settles on its own every 6 hours whenever
          deposits are pending
        </p>
        <div className="contract-box" data-testid="contract">
          <span>Settlement contract (chain id {EVIDENCE.chainId})</span>
          <a href={EVIDENCE.explorerContract} target="_blank" rel="noreferrer" className="mono big">
            {EVIDENCE.contract}
          </a>
          <span className="links">
            <a href={EVIDENCE.explorerContract} target="_blank" rel="noreferrer">
              Explorer ↗
            </a>{" "}
            ·{" "}
            <a href={EVIDENCE.explorerDeployTx} target="_blank" rel="noreferrer">
              Deploy tx ↗
            </a>{" "}
            ·{" "}
            <a href={explorerAddress(EVIDENCE.deployer)} target="_blank" rel="noreferrer">
              Sequencer {shorten(EVIDENCE.deployer)} ↗
            </a>{" "}
            ·{" "}
            <a href={GITHUB_REPO} target="_blank" rel="noreferrer">
              GitHub ↗
            </a>{" "}
            ·{" "}
            <a href={PROJECT_PAGE} target="_blank" rel="noreferrer">
              Project page ↗
            </a>
          </span>
        </div>
      </header>

      <p className="explorer-note" data-testid="explorer-note">
        <strong>Explorer note:</strong> explore.qore.network defaults to Mainnet — switch to
        Testnet to see the transactions linked on this page.
      </p>

      <section className="stats" data-testid="live-stats">
        <h2>On-chain state</h2>
        <p className="source">{sourceLabel}</p>
        <div className="stat-grid">
          <div className="stat" data-testid="batch-count">
            <span className="stat-value">{batchCount}</span>
            <span className="stat-label">batches settled (batchCount)</span>
          </div>
          <div className="stat" data-testid="last-batch">
            <span className="stat-value">{lastBatchId ?? "—"}</span>
            <span className="stat-label">last batch id</span>
          </div>
          <div className="stat" data-testid="total-deposited">
            <span className="stat-value">{deposited} QOR</span>
            <span className="stat-label">total deposited</span>
          </div>
          <div className="stat" data-testid="total-withdrawn">
            <span className="stat-value">{withdrawn} QOR</span>
            <span className="stat-label">total withdrawn</span>
          </div>
          <div className="stat" data-testid="deployer-deposit">
            <span className="stat-value">{deployerDeposit} QOR</span>
            <span className="stat-label">deployer deposit remaining</span>
          </div>
          <div className="stat" data-testid="contract-balance">
            <span className="stat-value">{contractBalance} QOR</span>
            <span className="stat-label">contract balance (deposited − withdrawn)</span>
          </div>
        </div>
      </section>

      {autoDeposit && settlingBatch && (
        <section data-testid="auto-deposit">
          <h2>Auto-deposit path — live on the testnet</h2>
          <p>
            Deposit #{autoDepositNumber} arrived on L1, the watcher picked it up, and the next
            batch credited it into the rollup balance — with no operator intervention at any
            step. Every hash below links to the explorer.
          </p>
          <ol className="flow-steps">
            <li>
              <strong>
                Step 1 — L1 deposit arrives: {uqorToQor(autoDeposit.amountUqor)} QOR
              </strong>
              <br />
              EVM tx <span className="mono">{autoDeposit.tx}</span>
              <br />
              Cosmos tx{" "}
              <HashLink hash={autoDeposit.cosmosTx} label={autoDeposit.cosmosTx} /> · block{" "}
              <a href={explorerBlock(autoDeposit.block)} target="_blank" rel="noreferrer">
                {autoDeposit.block.toLocaleString("en-US")}
              </a>{" "}
              · {formatTime(autoDeposit.at)}
            </li>
            <li>
              <strong>Step 2 — the watcher auto-credits it</strong>
              <br />
              The deposit watcher scans the contract&apos;s <code>Deposited</code> logs and
              records the deposit; the sequencer credits it in the next batch. No operator
              touched the rollup state
              {balanceBefore && balanceAfter && (
                <>
                  : the deployer rollup balance moved from {uqorToQor(balanceBefore)} QOR to{" "}
                  {uqorToQor(balanceAfter)} QOR — +{uqorToQor(creditedUqor)} QOR credited
                  {sentUqor > 0n && (
                    <>
                      , −{uqorToQor(sentUqor)} QOR sent in the batch&apos;s own tx
                    </>
                  )}
                </>
              )}
              .
            </li>
            <li>
              <strong>Step 3 — batch #{settlingBatch.batchId} settles it</strong>
              <br />
              Submit tx{" "}
              <HashLink hash={settlingBatch.cosmosTx} label={settlingBatch.cosmosTx} />
              <br />
              EVM tx <span className="mono">{settlingBatch.submitTx}</span> · block{" "}
              <a href={explorerBlock(settlingBatch.block)} target="_blank" rel="noreferrer">
                {settlingBatch.block.toLocaleString("en-US")}
              </a>{" "}
              · {formatTime(settlingBatch.settledAt)}
            </li>
          </ol>
          {depositChecks && (
            <div
              className={`deposit-check ${depositChecks.ok ? "ok" : "bad"}`}
              data-testid="deposit-check"
            >
              <strong>
                {depositChecks.ok
                  ? "✓ Deposit-credit check OK — credited deposits never exceed supporting L1 deposits"
                  : `✗ Deposit-credit check FAILED — ${depositChecks.failures.join("; ")}`}
              </strong>
              <span>
                Verified by the watchtower&apos;s deposit-credit checks (per-depositor and
                aggregate totals against totalDeposited) · run {formatTime(latest.at)}
              </span>
            </div>
          )}
        </section>
      )}

      <section data-testid="batches">
        <h2>Settled batches</h2>
        <p>
          Every batch carries a 4,627-byte ML-DSA-87 signature, verified on-chain against the
          sequencer&apos;s registered key before the state root is recorded. Click any submit tx to
          see it on the explorer.
        </p>
        <div className="batch-list">
          {EVIDENCE.batches.map((b) => (
            <BatchCard
              key={b.batchId}
              batch={b}
              liveBatch={live?.batches[b.batchId]}
            />
          ))}
        </div>
      </section>

      <section data-testid="full-cycle">
        <h2>Full cycle — deposit → batches → Merkle withdrawal → reverted attacks</h2>
        <p>
          Every step below is a real transaction on the Diana testnet, in chronological
          order — the genesis cycle first, then the auto-credit cycle (deposit 0.1 QOR →
          batch #3 → deployer withdrawal), then six fresh-account cycles (batches #4–#7,
          #9 and #10), then the independent outsider cycle (Maskur&apos;s 0.05 QOR deposit →
          batch #11 → Merkle withdrawal). Nine full cycles in total.
        </p>
        <ol className="cycle">
          {cycleSteps.map((step) => {
            if (step.kind === "seed") {
              return (
                <li key="seed">
                  <strong>Genesis funding</strong> — the{" "}
                  {uqorToQor(EVIDENCE.cycle.seed?.amountUqor ?? "0")} QOR L1 deposit above was
                  credited by hand into the rollup state before batch #0, before the deposit
                  watcher existed. It is the one hand-credited deposit, recorded in{" "}
                  <code>deployments/deposits.json</code> with status “genesis” so it is never
                  credited twice; every later deposit flows in automatically via the watcher.
                </li>
              );
            }
            if (step.kind === "deposit") {
              const d = step.deposit;
              const auto = isAutoCredited(d.tx);
              return (
                <li key={`deposit-${d.tx}`}>
                  <strong>
                    Deposit {uqorToQor(d.amountUqor)} QOR{auto ? " (auto-credit cycle)" : ""}
                  </strong>{" "}
                  — <HashLink hash={d.cosmosTx} label={shorten(d.tx)} /> · block{" "}
                  {d.block.toLocaleString("en-US")} · {formatTime(d.at)}
                  {auto && (
                    <> — picked up by the deposit watcher and credited by the next batch</>
                  )}
                </li>
              );
            }
            if (step.kind === "settle") {
              const b = step.batch;
              const depositTotal = b.deposits.reduce((s, d) => s + BigInt(d.amountUqor), 0n);
              return (
                <li key={`settle-${b.batchId}`}>
                  <strong>
                    Settle batch #{b.batchId} ({b.txCount} tx{b.txCount === 1 ? "" : "s"}
                    {b.deposits.length > 0 && (
                      <>
                        {" "}+ {b.deposits.length} deposit{b.deposits.length === 1 ? "" : "s"} of{" "}
                        {Number(depositTotal).toLocaleString("en-US")} uqor, auto-credited
                      </>
                    )}
                    )
                  </strong>{" "}
                  — <HashLink hash={b.cosmosTx} label={shorten(b.submitTx)} /> · block{" "}
                  {b.block.toLocaleString("en-US")}
                </li>
              );
            }
            if (step.kind === "withdraw") {
              const w = step.withdrawal;
              return (
                <li key={`withdraw-${w.tx}`}>
                  <strong>
                    Merkle-proof withdrawal — {uqorToQor(w.amountUqor)} QOR, no sequencer
                  </strong>{" "}
                  — {withdrawerLabel(w.account)}{" "}
                  {w.account && (
                    <>
                      <a
                        href={explorerAddress(w.account)}
                        target="_blank"
                        rel="noreferrer"
                        className="mono"
                      >
                        {shorten(w.account)}
                      </a>{" "}
                    </>
                  )}
                  proved its {Number(w.amountUqor).toLocaleString("en-US")} uqor balance
                  against batch #{w.batchId ?? "—"}&apos;s state root with a{" "}
                  {w.proofSteps ?? "—"}-element Merkle proof and withdrew directly from the
                  contract.{" "}
                  <HashLink hash={w.cosmosTx} label={shorten(w.tx)} /> · block{" "}
                  {w.block.toLocaleString("en-US")}
                </li>
              );
            }
            if (step.kind === "revert") {
              const r = step.revert;
              const REVERT_COPY: Record<string, { title: string; body: string }> = {
                "double-withdraw": {
                  title: "Double-withdraw (attack demo) — REVERTED on-chain",
                  body: "the same Merkle-proof withdrawal sent again — the cumulative cap already covers the leaf balance. The contract rejected it",
                },
                "tampered-proof": {
                  title: "Tampered proof (attack demo) — REVERTED on-chain",
                  body: "a withdrawal with one flipped hex char in the proof — it no longer verifies against the state root. The contract rejected it",
                },
                replay: {
                  title: "Replayed batch (attack demo) — REVERTED on-chain",
                  body: `an already-settled batch (#${r.replayedBatchId ?? "—"}) resubmitted verbatim — the signature binds to the next batch id, so it cannot verify. The contract rejected it`,
                },
                "wrong-account": {
                  title: "Wrong-account withdrawal (attack demo) — REVERTED on-chain",
                  body: "a withdrawal with a valid Merkle proof belonging to a different account — the caller's leaf is not in the tree. The contract rejected it",
                },
                "stale-batch": {
                  title: "Stale batch id (attack demo) — REVERTED on-chain",
                  body: `a withdrawal against batch id ${r.fakeBatchId ?? "—"}, which does not exist — the batch check fails before the proof is examined. The contract rejected it`,
                },
              };
              const copy = REVERT_COPY[r.reason] ?? {
                title: `${r.reason} (attack demo) — REVERTED on-chain`,
                body: "the contract rejected it",
              };
              return (
                <li className="revert" key={r.reason}>
                  <strong>{copy.title}</strong> — {copy.body} (<code>{r.error}</code>):
                  receipt status <code>{r.receiptStatus}</code>
                  {r.withdrawnBefore !== null && r.withdrawnAfter !== null && (
                    <>
                      , cumulative withdrawnAmount stayed at{" "}
                      {Number(r.withdrawnAfter).toLocaleString("en-US")} uqor
                    </>
                  )}
                  {r.batchCountBefore !== null && r.batchCountAfter !== null && (
                    <>
                      , batchCount stayed at {r.batchCountBefore} → {r.batchCountAfter}
                    </>
                  )}
                  .{" "}
                  <HashLink hash={r.cosmosTx} label={shorten(r.tx)} /> · block{" "}
                  {r.block.toLocaleString("en-US")}
                </li>
              );
            }
            return (
              <li className="revert" key="forged">
                <strong>Forged batch — REVERTED on-chain</strong> — a genuine ML-DSA-87 signature
                over the WRONG digest, submitted by the sequencer itself. The contract rejected
                it (<code>InvalidBatchSignature</code>): receipt status{" "}
                <code>{EVIDENCE.cycle.forged.receiptStatus}</code>, batchCount stayed at{" "}
                {EVIDENCE.cycle.forged.batchCountBefore} → {EVIDENCE.cycle.forged.batchCountAfter}
                .{" "}
                <HashLink
                  hash={EVIDENCE.cycle.forged.cosmosTx}
                  label={shorten(EVIDENCE.cycle.forged.tx)}
                />{" "}
                · block {EVIDENCE.cycle.forged.block.toLocaleString("en-US")}
              </li>
            );
          })}
        </ol>
        <h3>Final rollup balances</h3>
        <table className="balances">
          <thead>
            <tr>
              <th>Account</th>
              <th>Balance (uqor)</th>
              <th>Balance (QOR)</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(EVIDENCE.balances).map(([addr, bal]) => (
              <tr key={addr}>
                <td className="mono">{addr}</td>
                <td>{Number(bal).toLocaleString("en-US")}</td>
                <td>{uqorToQor(bal)}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Total (conserved from the {uqorToQor(t.totalDepositedUqor)} QOR deposited)</td>
              <td>
                {Object.values(EVIDENCE.balances)
                  .reduce((a, b) => a + BigInt(b), 0n)
                  .toLocaleString("en-US")}
              </td>
              <td>
                {uqorToQor(
                  Object.values(EVIDENCE.balances).reduce((a, b) => a + BigInt(b), 0n),
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section data-testid="merkle-withdraw">
        <h2>Merkle-proof withdrawal</h2>
        {EVIDENCE.merkleWithdraw ? (
          <>
            <p>
              The user withdraws by presenting a Merkle proof for their balance leaf against a
              settled batch&apos;s state root — directly to the contract, with no sequencer
              involvement. The sequencer cannot block a withdrawal: the proof is verified
              on-chain against the settled root, and a cumulative per-account cap means the
              same leaf can never pay out twice.
            </p>
            <dl className="merkle-details">
              {EVIDENCE.merkleWithdraw.batchId !== null && (
                <div>
                  <dt>Proved against batch</dt>
                  <dd>#{EVIDENCE.merkleWithdraw.batchId}</dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.stateRoot && (
                <div>
                  <dt>Batch state root</dt>
                  <dd className="mono">{EVIDENCE.merkleWithdraw.stateRoot}</dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.proofSteps !== null && (
                <div>
                  <dt>Merkle proof</dt>
                  <dd>{EVIDENCE.merkleWithdraw.proofSteps} steps</dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.amountUqor && (
                <div>
                  <dt>Amount withdrawn</dt>
                  <dd>
                    {Number(EVIDENCE.merkleWithdraw.amountUqor).toLocaleString("en-US")} uqor (
                    {uqorToQor(EVIDENCE.merkleWithdraw.amountUqor)} QOR)
                  </dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.account && (
                <div>
                  <dt>Withdrawing account</dt>
                  <dd>
                    <a
                      href={explorerAddress(EVIDENCE.merkleWithdraw.account)}
                      target="_blank"
                      rel="noreferrer"
                      className="mono"
                    >
                      {EVIDENCE.merkleWithdraw.account}
                    </a>{" "}
                    {EVIDENCE.merkleWithdraw.account.toLowerCase() ===
                    EVIDENCE.deployer.toLowerCase()
                      ? "(the deployer — withdrawing its own leaf; the withdrawal path makes no sequencer call)"
                      : EVIDENCE.merkleWithdraw.account.toLowerCase() === USER_WALLET
                        ? "(independent user wallet — not the sequencer)"
                        : EVIDENCE.merkleWithdraw.account.toLowerCase() === MASKUR_WALLET
                          ? "(independent outsider — Maskur, volunteer tester; not the sequencer)"
                          : "(fresh test account — not the sequencer; builder-run test, not an independent outsider)"}
                  </dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.leaf && (
                <div>
                  <dt>Merkle leaf</dt>
                  <dd className="mono">{EVIDENCE.merkleWithdraw.leaf}</dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.proof && (
                <div>
                  <dt>Proof elements</dt>
                  <dd>
                    <ol className="proof-list">
                      {EVIDENCE.merkleWithdraw.proof.map((p) => (
                        <li key={p} className="mono">
                          {p}
                        </li>
                      ))}
                    </ol>
                  </dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.withdrawnBefore !== null &&
                EVIDENCE.merkleWithdraw.withdrawnAfter !== null && (
                  <div>
                    <dt>Cumulative withdrawn cap</dt>
                    <dd>
                      {Number(EVIDENCE.merkleWithdraw.withdrawnBefore).toLocaleString("en-US")} →{" "}
                      {Number(EVIDENCE.merkleWithdraw.withdrawnAfter).toLocaleString("en-US")}{" "}
                      uqor — the same leaf can never pay out twice
                    </dd>
                  </div>
                )}
              {EVIDENCE.merkleWithdraw.tx && EVIDENCE.merkleWithdraw.cosmosTx && (
                <div>
                  <dt>Withdrawal tx</dt>
                  <dd>
                    <HashLink
                      hash={EVIDENCE.merkleWithdraw.cosmosTx}
                      label={shorten(EVIDENCE.merkleWithdraw.tx)}
                    />
                    {EVIDENCE.merkleWithdraw.block !== null && (
                      <>
                        {" "}· block{" "}
                        {EVIDENCE.merkleWithdraw.block.toLocaleString("en-US")}
                      </>
                    )}
                  </dd>
                </div>
              )}
              {EVIDENCE.merkleWithdraw.at && (
                <div>
                  <dt>Withdrawn</dt>
                  <dd>{formatTime(EVIDENCE.merkleWithdraw.at)}</dd>
                </div>
              )}
            </dl>
            {EVIDENCE.merkleWithdraw.note && <p>{EVIDENCE.merkleWithdraw.note}</p>}
          </>
        ) : (
          <div className="placeholder">
            <p>
              <strong>Coming in v2 — evidence pending.</strong> The settlement contract is being
              redeployed with Merkle-proof withdrawal: any user will be able to withdraw funds
              by proving their balance against a settled batch&apos;s state root with a Merkle
              proof, without any help from the sequencer. The verified withdrawal (batch,
              state root, proof size, tx) will appear here once the v2 cycle runs.
            </p>
          </div>
        )}
      </section>

      <section data-testid="watchtower">
        <h2>Watchtower</h2>
        <p>
          <code>npm run watchtower</code> re-verifies every batch off-chain: the ML-DSA-87
          signature against the sequencer&apos;s registered key, the state replay, the receipt
          hash, the ML-KEM decrypt check, the genesis-funding cross-check against the
          contract&apos;s cumulative totalDeposited, and the deposit credit check — every
          credited deposit matched against the on-chain <code>Deposited</code> logs, with the
          credited total checked against totalDeposited in aggregate and per depositor.
        </p>
        <p className="source" data-testid="watchtower-live-status">
          {wtStatus === "live" && wtLive ? (
            <>
              Live status — last run {formatTime(wtLive.lastRun)} · {wtLive.batchesVerified}/
              {wtLive.totalBatches} batches verified ·{" "}
              {wtLive.status === "ok" ? "✓ OK" : "✗ FAIL"} ·{" "}
              {uqorToQor(wtLive.depositsCreditedUqor)} QOR deposits credited
            </>
          ) : wtStatus === "loading" ? (
            "Checking the live watchtower status…"
          ) : (
            <>
              Live watchtower status unavailable — showing the last verified run from the
              evidence file (run {formatTime(latest.at)} · {okCount}/{latest.results.length}{" "}
              batches verified)
            </>
          )}
        </p>
        <div className={`watchtower-status ${wtDisplay.allOk ? "ok" : "bad"}`}>
          <strong>
            {wtDisplay.allOk
              ? `ALL BATCHES OK — ${wtDisplay.verified}/${wtDisplay.total} batches verified`
              : `VERIFICATION FAILED — ${wtDisplay.verified}/${wtDisplay.total} batches OK`}
          </strong>
          <span>
            Latest run {formatTime(wtDisplay.at)} · decrypt check {latest.decryptCheck}
          </span>
          {latestBatchResult && (
            <span>
              Latest batch #{latestBatchResult.batchId}:{" "}
              {latestBatchResult.ok ? "✓ OK" : "✗ FAIL"}
            </span>
          )}
        </div>
        <ul className="watchtower-results">
          {latest.results.map((r) => (
            <li key={r.batchId}>
              Batch #{r.batchId}: {r.ok ? "✓ OK" : `✗ FAIL — ${r.failures.join("; ")}`}
            </li>
          ))}
        </ul>
        {depositChecks ? (
          <p data-testid="watchtower-deposit-check">
            Deposit-credit check: {depositChecks.ok ? "✓ OK" : "✗ FAIL"} — credited deposits
            never exceed supporting L1 deposits
            {!depositChecks.ok && depositChecks.failures.length > 0 && (
              <> ({depositChecks.failures.join("; ")})</>
            )}
          </p>
        ) : (
          <p className="muted">Deposit-credit check: not run in this watchtower version.</p>
        )}
        {tamper && (
          <div className="tamper-demo">
            <h3>Tamper-catch demo (same day, minutes earlier)</h3>
            <p>{tamper.tampered}</p>
            <ul>
              {tamper.results.map((r) => (
                <li key={r.batchId}>
                  Batch #{r.batchId}:{" "}
                  {r.ok ? "✓ OK" : `✗ FAIL — ${r.failures.join("; ")}`}
                </li>
              ))}
            </ul>
            <p>
              The watchtower failed the tampered batch on {tamperFailures} independent checks and failed the
              next batch on the broken state-root chain. Restoring the file returned ALL BATCHES
              OK. Run log:{" "}
              <a
                href={`${GITHUB_REPO}/blob/main/deployments/watchtower-log.json`}
                target="_blank"
                rel="noreferrer"
              >
                deployments/watchtower-log.json ↗
              </a>
            </p>
          </div>
        )}
      </section>

      <footer>
        <p>
          <strong>Honest limits:</strong> single sequencer, no fraud proofs, operator-seeded
          genesis funding, demo-grade — see{" "}
          <a href={`${GITHUB_REPO}/blob/main/THREAT_MODEL.md`} target="_blank" rel="noreferrer">
            THREAT_MODEL.md ↗
          </a>
          . Read-only dashboard: no wallet connection, no transactions. All numbers come from the
          Diana testnet or the verified evidence in{" "}
          <a href={`${GITHUB_REPO}/tree/main/deployments`} target="_blank" rel="noreferrer">
            deployments/ ↗
          </a>
          .
        </p>
        <p className="muted">
          QoreRollup · QoreChain Developer Fest “Build Before Q-Day” · Protocol Builders ·{" "}
          <a href={EXPLORER_URL} target="_blank" rel="noreferrer">
            explore.qore.network
          </a>{" "}
          (switch to Testnet)
        </p>
      </footer>
    </div>
  );
}
