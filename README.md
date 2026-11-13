# Side Quest Coin

**Powered by Servo · SRVO**

> I have a plan. Also, I have six other plans.

Side Quest Coin is a personal creative project about curiosity, unfinished plans, and the excitement of starting another side quest. Its world is a playful retro pixel-art town, explored by a little robot inventor called Sprocket, the working mascot name. Servo is the motor that moves the side quests.

![Side Quest Coin pixel-art concept](concept-preview.png)

Open [the interactive concept](concept-preview.html) in a browser, or view the [mobile preview](concept-preview-mobile.png). The concept uses a few external script libraries, so an internet connection helps it display fully.

The town has four destinations:

| Destination | Personal connection |
| --- | --- |
| Commons Square | Community organizing and bringing people together |
| Rewilding Grove | Environmentalism and caring for the natural world |
| Heritage Hall | Historic preservation and giving old places another chapter |
| Scheme Shack | Playful, overcomplicated money-making experiments |

## Current status — November 13, 2026

**The first devnet practice exercise is complete.** Servo (Devnet Test), symbol SRVOTEST, was created with **3,600,000.000000 tokens**, and a **6.000000-token** transfer to a second practice wallet was verified. Creation, issuance, and transfer all reached finalized commitment. Only free test SOL was used.

No real money has been spent. This repository contains a learning experiment with **no financial value**, no market-price claim, and no live-token launch. Creating a live token or making token-related financial commitments requires separate approval from the project owner. The practice runner has no paid funding path.

The public brand choice is **Servo / SRVO**, under the **Side Quest Coin** project name. There is a known naming overlap: another project calls its token [Servo Coin (SVO)](https://servo.network/). This project does not claim an unused or exclusive name. Broader naming checks remain open before any public token launch.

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

The completed devnet exercise provides a verified example for a short portfolio case study connecting the personal story, pixel world, and token experiment. The next steps are a balance screenshot and a plain-language explanation of what was learned, using the transaction links and results above as evidence. Each town destination can later open a real project page. Public artwork hosting and an online portfolio site can follow once their presentation and hosting choices are settled.

The source material for this workflow is Solana's [token quickstart](https://solana.com/docs/tokens/quickstart), [Token-2022 metadata guide](https://solana.com/docs/tokens/extensions/metadata), and [network reference](https://solana.com/docs/references/clusters). Current local progress files and wallet sessions are intentionally excluded from the repository.
