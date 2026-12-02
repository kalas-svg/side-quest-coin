# Side Quest Coin

**Powered by Servo · SRVO**

> I have a plan. Also, I have six other plans.

Side Quest Coin is a personal creative project about curiosity, unfinished plans, and the excitement of starting another side quest. Its world is a playful retro pixel-art town, explored by a little robot inventor called Sprocket, the working mascot name. Servo is the motor that moves the side quests.

**Servo (SRVO) launched on Solana mainnet on December 1, 2026.** Its mint address is [`4huthQxDADUz2Kbkd6Z4LrURa5TZG2em3s8d84q9xi7t`](https://explorer.solana.com/address/4huthQxDADUz2Kbkd6Z4LrURa5TZG2em3s8d84q9xi7t). The devnet exercise below is historical practice, not the current token.

![Side Quest Coin pixel-art concept](concept-preview.png)

Open [the interactive concept](concept-preview.html) in a browser, or view the [mobile preview](concept-preview-mobile.png). The concept uses a few external script libraries, so an internet connection helps it display fully.

The town has four destinations:

| Destination | Personal connection |
| --- | --- |
| Commons Square | Community organizing and bringing people together |
| Rewilding Grove | Environmentalism and caring for the natural world |
| Heritage Hall | Historic preservation and giving old places another chapter |
| Tinker Shack | Playful inventions and small creative experiments |

## Devnet practice snapshot — November 28, 2026

**Pool creation, a tiny buy/sell, and a 1% liquidity withdrawal are complete on devnet.** The buy used **0.000100000 test SOL** and received **71.677004 SRVOTEST**. Selling exactly those tokens returned **0.000099501 test SOL**. The subsequent partial withdrawal returned **359.999663 SRVOTEST + 0.000500004 test SOL**. All transactions finalized and their actual balances were verified separately from the unsigned simulations.

| Practice result | Finalized slot | Receipt |
| --- | --- | --- |
| Buy 71.677004 SRVOTEST | 527,297,107 | [Buy transaction](https://explorer.solana.com/tx/qWmTf3eie7ro5L81mXqHA2wKg6wkRoHQ6P1V9cCgqb7AyurNeqx8wTqqASgoLBKuvGnAbgQUj5n32q2SRsrbZFv?cluster=devnet) |
| Sell 71.677004 SRVOTEST | 527,297,116 | [Sell transaction](https://explorer.solana.com/tx/4cQXAXfGxQeb7v6ntPxLSCJrejnzyRQtZKvDExL9Jm99B236rqGBJawT324a55mfJLehrGPc65LR3pF5BbCr5wdx?cluster=devnet) |
| Redeem 0.013416406 LP tokens for a partial withdrawal | 527,307,710 | [Withdrawal transaction](https://explorer.solana.com/tx/2CFPUSDrs47PCxRoAX6zCDK6t7mu5BVj5W4wmGBZ1WZAJzj8NTjsvwr6NMEzLvkoEv2LBZjoqcAWBwdcXZYaayen?cluster=devnet) |

The buy/sell wallet debit was **0.000010499 test SOL**: a **0.000000499** difference between buy input and sell output, plus **0.000010000** in network fees. Immediately after those trades, the practice payer held **0.263764421 test SOL**. The [public trade snapshot](docs/pool-trade-results.json) preserves that stage's receipts and balances.

The withdrawal redeemed **0.013416406 LP tokens**, 1% of the original owner balance rounded down, and retained **1.328224280 LP tokens**. After its **0.000005000 test-SOL** network fee, the wallet gained **0.000495004 test SOL** and now holds **0.264259425 test SOL**. The [public withdrawal snapshot](docs/pool-withdraw-results.json) records the finalized receipt and checked state. The redemption returned part of the practice deposit; the remaining shares and pool stay active. All assets are devnet test assets with no financial value; no real-money funding was used.

The pool was created earlier with **36,000.000000 SRVOTEST + 0.050000000 test SOL** (wrapped as WSOL), finalized at slot **527,293,617**. Creation debited **0.230774560 test SOL**, including its reserve, creation charge, account deposits, and network fee. After the buy and sell, its vaults held **36,000.000000 SRVOTEST + 0.050000499 test SOL**. After the partial withdrawal, they hold **35,640.000337 SRVOTEST + 0.049500495 test SOL**, including accrued protocol and fund fees. The withdrawal left those fee counters unchanged.

[View the pool](https://explorer.solana.com/address/CSyvtBVEvL59JQDdThiY9oLjqiMh1KYEMeqHoU6AW8dd?cluster=devnet), [view the finalized creation transaction](https://explorer.solana.com/tx/4kb95fVsyinByP2TUjD63sT8sTyjcWAuvyYFJfmo6Mxm2Ti23bc8nHwB4g9QoPM2t8LFsPgBfqiGVhPGK6EptzWp?cluster=devnet), or inspect the [public creation snapshot](docs/pool-creation-results.json).

At that devnet snapshot, the token distribution was **3,564,353.999663** in the issuer wallet, **6.000000** in the recipient wallet, and **35,640.000337** in the pool, preserving the **3,600,000.000000** test-token supply. The issuer held all remaining **1.328224280 LP tokens**, roughly 99% of the original shares. The selected LP tokens were burned by the protocol to redeem that share; the test-token supply, mint and metadata authorities, and remaining LP account were unchanged.

## Earlier token exercise — November 13, 2026

**The first devnet practice exercise is complete.** Servo (Devnet Test), symbol SRVOTEST, was created with **3,600,000.000000 tokens**, and a **6.000000-token** transfer to a second practice wallet was verified. Creation, issuance, and transfer all reached finalized commitment. Only free test SOL was used.

That earlier devnet exercise used test assets with **no financial value**. Servo has since launched on mainnet as noted above. The practice runner has no paid funding path.

The public brand choice is **Servo / SRVO**, under the **Side Quest Coin** project name. There is a known naming overlap: another project calls its token [Servo Coin (SVO)](https://servo.network/). This project does not claim an unused or exclusive name.

### Verified owner-session snapshot

Verified on **November 13, 2026 at 3:21 p.m. Eastern (20:21 UTC)**, at finalized slot **521,942,855**. [View the practice mint on Solana Explorer](https://explorer.solana.com/address/EWGHg5JoxernTPC1KkACMhwd1FbkgZAuYddpCoaxm1aJ?cluster=devnet).

| Observed result | Amount (SRVOTEST) |
| --- | --- |
| Total supply | **3,600,000.000000** |
| [Issuer balance](https://explorer.solana.com/address/B7fuENQQd1GEwBtxWv9GDQPoo2WN839PSCEmW4R2oh5W?cluster=devnet) | **3,599,994.000000** |
| [Recipient balance](https://explorer.solana.com/address/DPe8rpCf9u4fNq8qbyewAjojucyPogGPTyGcf3As1w74?cluster=devnet) | **6.000000** |

The finalized transactions are:

- [Create the mint and metadata](https://explorer.solana.com/tx/4xGpMyUE7HKgFESmQ8WaA1iWbguos3SvJcqVmXZm2FenW4Hxxvwijr3A6kTwLWL7PR929kSiZ6ssaGtKwSK2HmWq?cluster=devnet).
- [Issue the selected practice supply](https://explorer.solana.com/tx/4Vm4qaBEm6tRXZPyCTzgReQAeaUV1SLfrhYrknHCkqChn5yJkfg2ZCSGhGeFwG4zpcosWxUnpdoFaaLq9vv6cxKM?cluster=devnet).
- [Transfer six practice tokens](https://explorer.solana.com/tx/3bXfnJeMd93kfSoC7SyBrjkH6meWKZjmcMiH6AtrEkVDqtw42LgpaXxsdQs8vHTbDsFUVFfenZ2waTNp51QmaDK2?cluster=devnet).

The issuer retains minting, metadata-update, and metadata-pointer permission. The verified mint has no freeze authority or transfer-fee extension. Its name and symbol are present; the artwork URI remains empty while public hosting is pending.

The [machine-readable results](docs/devnet-results.json) are a read-only snapshot of the project owner's completed session. They do not configure a fresh clone: follow the setup below to generate your own practice wallets and token. Balances and metadata can change later, and devnet can reset.

## The practice token

| Setting | Selected value |
| --- | --- |
| Network | Solana devnet |
| Practice name | Servo (Devnet Test) |
| Practice symbol | SRVOTEST |
| Selected practice issuance | **3,600,000.000000 tokens** |
| Decimal places | 6 |
| Smallest-unit amount | 3,600,000,000,000 |
| Test transfer | 6.000000 tokens to a second practice wallet |
| Token program | Token-2022 |
| Mint extensions | MetadataPointer and TokenMetadata only |
| Minting permission | Retained by the practice issuer while learning |
| Metadata-update permission | Retained by the practice issuer |
| Freeze authority | None |
| Transfer fees | None |
| Artwork and metadata URI | Pending; the initial on-chain URI is empty |

The selected issuance is the amount this runner is designed to create. Because the issuer retains minting permission, the token does not have an immutable supply. Name and symbol are stored on the mint; the local [metadata draft](metadata/servo.devnet.json) has not been publicly hosted or attached as an artwork URI.

Devnet is a public practice network. Its test SOL pays practice account deposits and transaction fees, and its assets have no financial value. Devnet can reset, and free faucets or public endpoints can be unavailable. See [Solana's network guide](https://solana.com/docs/references/clusters).

## Pool rehearsal: preparation and simulation

The pool tools are specific to the project owner's recorded mint, wallets, and pool. They are not configured by the fresh-wallet token setup below. A fresh clone can run the offline tests and inspect the public snapshots, but cannot use its newly generated wallets with these pool commands; the owner's private keys and runtime journals are not published.

The preparation stage rehearsed a **Raydium CPMM pool on Solana devnet** using the existing Servo practice mint. The selected starting amounts are **36,000.000000 SRVOTEST** and **0.050000000 free test SOL**, wrapped for the pool as devnet WSOL. These are rehearsal inputs with no financial value.

The [pool configuration](pool-config.json) pins the official devnet endpoint, full genesis hash, existing practice payer and mint, Raydium's devnet program and fee accounts, and the selected amounts. The maximum total test-SOL debit is **0.300000000**, with at least **0.100000000** required to remain in the practice wallet. Current configuration requires a **0.150000000 test-SOL** creation fee and a **0.25%** pool trade fee; the optional extra creator fee is disabled. Account deposits and the network fee are checked separately.

```sh
npm run pool -- status
npm run pool -- simulate
```

This stage is **preparation and unsigned simulation only**. It does not read wallet secret files, sign or broadcast transactions, create a pool, or move assets. It has no sending command. Simulation uses the public practice wallet address and records its results separately in the local, Git-ignored `pool-devnet-report.json`. A proposed pool address or successful simulation is not evidence of an existing pool.

The original token exercise and its two-wallet verification remain separate. The pool creation verifier reconciles wallet balances with pool vaults and liquidity ownership; the original two-wallet completion check alone does not cover this stage. The preparation commands require the proposed pool to be absent and intentionally stop once that pool exists.

**Preparation verified November 28, 2026 at 11:32 a.m. Eastern.** The unsigned simulation succeeded at finalized slot **527,288,427**. Its hypothetical total debit was **0.230774560 test SOL**, including the 0.050000000 pool reserve, 0.150000000 creation charge, 0.030769560 in account deposits, and one 0.000005000 network fee. The hypothetical remaining wallet balance was **0.263774920 test SOL**.

The actual wallet retained **0.494549480 test SOL**, both original token balances and the total supply were unchanged, and the proposed pool accounts remained absent. No transaction was signed or broadcast. The [public preparation snapshot](docs/pool-preparation-results.json) records this evidence; it proves an unsigned rehearsal, not pool creation or completed trading.

Official references: Raydium's [devnet creation example](https://github.com/raydium-io/raydium-sdk-V2-demo/blob/master/src/cpmm/createCpmmPool.ts), [canonical program addresses](https://github.com/raydium-io/raydium-docs-v1/blob/main/reference/program-addresses.mdx), and [Token-2022 extension checks](https://github.com/raydium-io/raydium-cp-swap/blob/master/programs/cp-swap/src/utils/token.rs).

### Create the selected devnet pool

The project owner authorized **step 3: creating the selected devnet pool**. The separate [creation configuration](pool-create-config.json) records this narrow scope. The preparation tool remains unsigned and read-only; the creation tool requires an explicit sending flag:

```sh
npm run pool:create -- create --send-devnet
npm run pool:create -- verify
```

Creation rechecks the devnet identity, exact pool instructions, wallet balances, and budget, and simulates before using the dedicated practice payer's local key. The transaction signature is journaled before submission. A pending or uncertain attempt must be reconciled; the tool does not automatically build a replacement transaction. A matching finalized attempt is verified without depositing again.

The local `pool-create-session.json` and `pool-create-report.json` belong to this checkout and are excluded from Git. Wallet keys remain under `.private/`. No new token, paid funding, mainnet deployment, token swaps, liquidity lock, or liquidity withdrawal is included in this creation command.

The pool creation verifier describes the creation stage before any swaps. After trades, use the trade verifier below. The original `devnet.mjs verify` checks the earlier two-wallet-only distribution and will no longer describe the new distribution across wallets and the pool. The dated original exercise snapshot remains historical evidence of that earlier stage.

### Tiny devnet buy and sell

The project owner authorized **step 4: a small devnet buy followed by a sell**. The [trade configuration](pool-trade-config.json) fixes the buy at **0.000100000 test SOL**. The sell uses exactly the practice Servo received from that finalized buy. It does not sell the issuer's pre-existing token allocation. Each trade rejects an output more than **0.5% below its fresh quote**. The maximum total test-SOL debit is **0.010000000**, and at least **0.200000000** must remain in the practice wallet.

```sh
npm run pool:trade -- trade --send-devnet
npm run pool:trade -- verify
```

Each leg checks the selected devnet pool, balances, fees, and instructions and performs an unsigned simulation before signing. Each signed attempt is recorded before its single submission. An uncertain attempt must be reconciled by its saved signature; it is never automatically sent again. A sell starts only after the buy is finalized and its actual token receipt is verified.

If the public endpoint rate-limits a confirmation check, wait briefly and run `npm run pool:trade -- verify`. This checks the recorded signatures without submitting a trade. That recovery was verified in the owner's completed exercise after the endpoint interrupted the sell confirmation.

The pool's fees mean a buy followed by a sell generally returns less test SOL than it started with. Network fees are additional. This exercise checks how the pool behaves; its test assets have no financial value. It includes no liquidity withdrawal, LP lock or burn, or paid funding.

The separate local `pool-trade-session.json` and `pool-trade-report.json` are excluded from Git. The trade verifier covers the stage after trades and before withdrawal; the earlier creation verifier intentionally requires the original reserves. Use the withdrawal verifier after a withdrawal. Each snapshot remains dated evidence of its own stage.

### Small devnet liquidity withdrawal

The project owner authorized a small withdrawal from the same practice pool. The [withdrawal configuration](pool-withdraw-config.json) fixes the redemption at **0.013416406 LP tokens**, or **13,416,406 base units**: 1% of the owner's original LP balance, rounded down. The remainder stays in the pool. Redeeming a share burns those LP tokens as part of the pool's withdrawal instruction; it does not burn Servo tokens or lock the remaining shares.

```sh
npm run pool:withdraw -- withdraw --send-devnet
npm run pool:withdraw -- verify
```

The tool checks the selected devnet pool, computes the return from reserves after accrued protocol and fund fees, and simulates the exact withdrawal before opening the dedicated practice key. It sets a minimum return for each token no more than **0.5% below the fresh quote**. Temporary account deposits plus the network fee must fit within **0.010000000 test SOL**, leaving at least **0.200000000** in the wallet even before the returned SOL is credited.

The selected LP amount, both token destinations, temporary wrapped-SOL refund, and unchanged Servo supply are checked. The signature is recorded before a single submission. `verify` reconciles that recorded signature without signing or submitting another withdrawal. Its local session and report are excluded from Git; earlier token, creation, and trade snapshots remain historical records.

After a withdrawal, use this withdrawal verifier for current balances. The trade verifier intentionally checks the earlier LP supply and balances. This command includes no additional swaps, deposits, standalone LP burn or lock, LP-account closure, full withdrawal, or paid funding.

## Run the practice exercise

Use **Node.js 22 or newer**, npm, and **Python 3**. The runner uses Linux/macOS-style file permissions. Recorded checks were run on Linux; macOS and Windows have not been independently verified here.

### 1. Install and check the project

From a fresh clone, enter the repository folder and run:

```sh
npm ci --ignore-scripts
npm test
python3 preflight.py
```

The lockfile pins the installed dependency versions. These checks run offline after installation. The tests cover selected settings, exact integer amounts, network restrictions, signature formatting, and command guards. They do not prove that a token has been deployed or replace on-chain verification.

### 2. Prepare fresh practice wallets

```sh
npm run devnet -- prepare
npm run devnet -- status
```

`prepare` creates an issuer wallet, a recipient wallet, and a mint key specifically for this exercise. It makes no network request and never opens an existing live-asset wallet. Keys stay in `.private/devnet/`, using private directory and file permissions. Existing practice keys are never overwritten.

The command prints **your clone's practice payer address**. Public addresses and transaction records are saved in the local `devnet-session.json`. The active session and all keys are excluded from Git, so every fresh clone prepares its own practice session. Keep `.private/` local and private; never upload it or paste key contents into an issue or chat.

`status` reads the pinned devnet network without opening private keys. A newly prepared session will show that no token exists yet.

### 3. Request free test SOL

Visit the [official Solana faucet](https://faucet.solana.com/), select **Devnet**, and use the practice payer address printed by your own `prepare` command. Request the smallest available free test amount. Complete any sign-in or eligibility steps directly on that site.

Use the public practice address only; no existing wallet, wallet secret, purchase, or real SOL is needed. If the free faucet is unavailable or access is blocked, wait until free access is available. This runner has no paid funding fallback.

After the faucet reports success, check for a confirmed deposit:

```sh
npm run devnet -- status
```

Proceed when the practice payer has test SOL. The runner also contains a guarded `fund` command for a single automatic free request. The official RPC faucet was unavailable during the owner's initial setup; the browser faucet is the recommended free route for a fresh clone.

### 4. Create, issue, and transfer on devnet

The following commands send practice-network transactions. Each sending command requires the explicit `--send-devnet` flag:

```sh
npm run devnet -- create --send-devnet
npm run devnet -- mint --send-devnet
npm run devnet -- transfer --send-devnet
```

`create` makes the mint and initializes its name, symbol, and metadata pointer in one transaction. `mint` issues the selected **3,600,000.000000 SRVOTEST** to the issuer. `transfer` sends **6.000000 SRVOTEST** to the recipient, leaving **3,599,994.000000** with the issuer.

The runner fixes the endpoint to Solana devnet, checks the full devnet genesis hash, and requires the selected settings and financial boundaries to match before sending. It waits for finalized transactions, records public signatures before submission, and checks on-chain state before another attempt. Matching completed operations return without issuing or transferring again. Unresolved or conflicting state stops the command for review.

There are no mainnet, custom-network, paid-funding, or authority-revocation options.

### 5. Verify the result

```sh
npm run devnet -- verify
```

Verification reads the network, supply, decimal places, both balances, authorities, metadata, and extension list. It writes a local `devnet-report.json` with exact amounts and public Explorer links. If the exercise is incomplete, it saves the observed state and reports the missing completion.

The expected finished result is a supply of **3,600,000.000000 SRVOTEST**, an issuer balance of **3,599,994.000000**, and a recipient balance of **6.000000**, with the practice issuer retaining mint and metadata-update permission.

## Files and portfolio plans

- [practice-config.json](practice-config.json) records selected settings and authorization boundaries.
- [devnet.mjs](devnet.mjs) implements the limited practice workflow; `node devnet.mjs --help` shows its commands without network access.
- [preflight.py](preflight.py) checks the proposed configuration; [the runner tests](test/devnet.test.mjs) check the stricter selected settings and command guards.
- [sources.json](sources.json) records the reference material and checks still open.
- [concept-preview.html](concept-preview.html) and the PNG previews show the current world and mascot concept.
- [metadata/servo.devnet.json](metadata/servo.devnet.json) is a local metadata draft with artwork hosting still pending.
- [docs/devnet-results.json](docs/devnet-results.json) records public evidence from the completed owner session, separate from fresh-clone configuration and local runtime records.
- [pool-devnet.mjs](pool-devnet.mjs) implements the unsigned preparation stage, preserved in [docs/pool-preparation-results.json](docs/pool-preparation-results.json).
- [pool-create-devnet.mjs](pool-create-devnet.mjs) creates only the selected devnet pool and verifies the finalized receipt; [docs/pool-creation-results.json](docs/pool-creation-results.json) records its actual creation and balances.
- [pool-trade-devnet.mjs](pool-trade-devnet.mjs) checks and executes the limited buy/sell exercise; [docs/pool-trade-results.json](docs/pool-trade-results.json) preserves the finalized receipts, checked balances, and fee accounting.
- [pool-withdraw-devnet.mjs](pool-withdraw-devnet.mjs) checks and redeems only the selected 1% of the owner's original LP balance; [docs/pool-withdraw-results.json](docs/pool-withdraw-results.json) records the finalized withdrawal, retained shares, and returned test assets.

The completed devnet exercise provides a verified example for a short portfolio case study connecting the personal story, pixel world, and token experiment. The next steps are a balance screenshot and a plain-language explanation of what was learned, using the transaction links and results above as evidence. Each town destination can later open a real project page. Public artwork hosting and an online portfolio site can follow once their presentation and hosting choices are settled.

The source material for this workflow is Solana's [token quickstart](https://solana.com/docs/tokens/quickstart), [Token-2022 metadata guide](https://solana.com/docs/tokens/extensions/metadata), and [network reference](https://solana.com/docs/references/clusters). Current local progress files and wallet sessions are intentionally excluded from the repository.
