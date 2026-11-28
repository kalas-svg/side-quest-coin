import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  validateCreationConfig, creationDecision, validateSignerFileMetadata,
  validateMessageIntegrity, validateCreatedPoolState, main,
} from '../pool-create-devnet.mjs';
import { validateBudget, derivePoolAddresses } from '../pool-devnet.mjs';

const config = JSON.parse(await fs.readFile(new URL('../pool-create-config.json', import.meta.url), 'utf8'));
const payer = '7BskwAmrZY57pMbaAkeLYfpd3o63TCEETMgtq1b84RLY';
const other = '9o7xP6tgeBoT3xi4WeUDZCDfRQtMXoVZQmfUVTjopMTf';

test('creation authorization pins the selected devnet owner, operation and pool', () => {
  assert.doesNotThrow(() => validateCreationConfig(config));
  assert.equal(config.network, 'devnet');
  assert.equal(config.rpcUrl, 'https://api.devnet.solana.com');
  assert.equal(config.expectedGenesisHash, 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
  assert.equal(config.owner, payer);
  assert.equal(config.expectedPoolId, 'CSyvtBVEvL59JQDdThiY9oLjqiMh1KYEMeqHoU6AW8dd');
});

for (const [label, mutate] of [
  ['mainnet', (c) => { c.network = 'mainnet-beta'; }],
  ['custom RPC', (c) => { c.rpcUrl = 'https://api.mainnet-beta.solana.com'; }],
  ['different genesis', (c) => { c.expectedGenesisHash = 'unreviewed-genesis'; }],
  ['different payer', (c) => { c.owner = other; }],
  ['different pool', (c) => { c.expectedPoolId = other; }],
  ['different operation', (c) => { c.operation = 'swap'; }],
  ['missing devnet permission', (c) => { c.authorization.devnetPoolCreationAuthorized = false; }],
  ['real-money spending', (c) => { c.authorization.realMoneySpendingAuthorized = true; }],
  ['mainnet creation', (c) => { c.authorization.mainnetCreationAuthorized = true; }],
  ['financial commitments', (c) => { c.authorization.financialCommitmentsAuthorized = true; }],
]) {
  test(`creation authorization rejects ${label}`, () => {
    const changed = structuredClone(config);
    mutate(changed);
    assert.throws(() => validateCreationConfig(changed));
  });
}

const privateMetadata = () => ({
  directories: [
    { isDirectory: true, symlink: false, mode: 0o700 },
    { isDirectory: true, symlink: false, mode: 0o700 },
  ],
  file: { regularFile: true, symlink: false, mode: 0o600 },
});

test('signer metadata accepts only the dedicated private-directory/file permissions', () => {
  assert.doesNotThrow(() => validateSignerFileMetadata(privateMetadata()));
});

for (const [label, mutate] of [
  ['directory symlink', (m) => { m.directories[0].symlink = true; }],
  ['nondirectory parent', (m) => { m.directories[1].isDirectory = false; }],
  ['readable parent directory', (m) => { m.directories[0].mode = 0o755; }],
  ['signer symlink', (m) => { m.file.symlink = true; }],
  ['nonregular signer file', (m) => { m.file.regularFile = false; }],
  ['group-readable signer', (m) => { m.file.mode = 0o640; }],
  ['executable signer', (m) => { m.file.mode = 0o700; }],
]) {
  test(`signer metadata rejects ${label} without reading key contents`, () => {
    const changed = privateMetadata();
    mutate(changed);
    assert.throws(() => validateSignerFileMetadata(changed));
  });
}

const integrity = () => ({
  beforeBytes: Buffer.from('reviewed deterministic pool transaction message'),
  afterBytes: Buffer.from('reviewed deterministic pool transaction message'),
  signatureCount: 1, payer, signatureValid: true,
});

test('message integrity accepts the unchanged message and the one expected payer', () => {
  assert.doesNotThrow(() => validateMessageIntegrity(integrity()));
});

for (const [label, mutate] of [
  ['changed instruction bytes', (m) => { m.afterBytes[0] ^= 1; }],
  ['truncated message', (m) => { m.afterBytes = m.afterBytes.subarray(1); }],
  ['wrong payer', (m) => { m.payer = other; }],
  ['extra signature', (m) => { m.signatureCount = 2; }],
  ['missing signature', (m) => { m.signatureCount = 0; }],
  ['invalid signature verification', (m) => { m.signatureValid = false; }],
]) {
  test(`message integrity rejects ${label} without performing signing`, () => {
    const changed = integrity();
    mutate(changed);
    assert.throws(() => validateMessageIntegrity(changed));
  });
}

test('creation retains the selected total budget and fee reserve limits', () => {
  assert.doesNotThrow(() => validateBudget({ initialLamports: 400_000_000n, totalDebitLamports: 300_000_000n }));
  assert.throws(() => validateBudget({ initialLamports: 500_000_000n, totalDebitLamports: 300_000_001n }));
  assert.throws(() => validateBudget({ initialLamports: 399_999_999n, totalDebitLamports: 300_000_000n }));
});

test('only an absent pool with no recorded attempt may prepare a first transaction', () => {
  assert.equal(creationDecision({ journal: null, signatureStatus: null, poolExists: false, blockHeight: 100 }), 'prepare');
  assert.notEqual(creationDecision({ journal: null, signatureStatus: null, poolExists: true, blockHeight: 100 }), 'prepare');
});

for (const status of ['prepared', 'signed', 'submitted', 'uncertain', 'confirmed', 'finalized', 'failed', 'expired']) {
  test(`a recorded ${status} attempt never automatically rebuilds or resends`, () => {
    const journal = { signature: 'somebase58', lastValidBlockHeight: 100, status };
    for (const blockHeight of [99, 100, 101]) {
      const decision = creationDecision({ journal, signatureStatus: null, poolExists: false, blockHeight });
      assert(['wait', 'manual-review'].includes(decision));
    }
  });
}

test('a finalized successful signature takes only the idempotent verification path', () => {
  const journal = { signature: 'somebase58', lastValidBlockHeight: 100, status: 'uncertain' };
  assert.equal(creationDecision({ journal, signatureStatus: { confirmationStatus: 'finalized', err: null }, poolExists: true, blockHeight: 101 }), 'verify-finalized');
  assert.equal(creationDecision({ journal, signatureStatus: { confirmationStatus: 'confirmed', err: null }, poolExists: true, blockHeight: 101 }), 'wait');
});

test('failed or incomplete recorded attempts require review instead of a second submission', () => {
  const journal = { signature: 'somebase58', lastValidBlockHeight: 100 };
  assert.equal(creationDecision({ journal, signatureStatus: { confirmationStatus: 'finalized', err: { InstructionError: [0, 'failed'] } }, poolExists: false, blockHeight: 101 }), 'manual-review');
  assert.equal(creationDecision({ journal: {}, signatureStatus: null, poolExists: false, blockHeight: 101 }), 'manual-review');
  assert.equal(creationDecision({ journal, signatureStatus: null, poolExists: false, blockHeight: 101 }), 'manual-review');
});

const poolKeys = derivePoolAddresses();
const journal = { initialPayerLamports: '494549480', expectedTotalDebitLamports: '230774560' };
const finalState = {
  network: 'devnet', genesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  poolId: 'CSyvtBVEvL59JQDdThiY9oLjqiMh1KYEMeqHoU6AW8dd',
  programId: 'DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb',
  configId: '5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy', creator: payer,
  tradeFeeRate: '2500', createPoolFeeLamports: '150000000', creatorFeeEnabled: false, status: 0,
  token0Mint: poolKeys.token0Mint.toBase58(), token1Mint: poolKeys.token1Mint.toBase58(),
  token0Program: poolKeys.token0Program.toBase58(), token1Program: poolKeys.token1Program.toBase58(),
  observationId: poolKeys.observationId.toBase58(),
  vaults: [
    { address: poolKeys.vault0.toBase58(), programId: poolKeys.token0Program.toBase58(), mint: poolKeys.token0Mint.toBase58(), owner: poolKeys.authority.toBase58(), amountRaw: '50000000', initialized: true, frozen: false, delegate: null, closeAuthority: null },
    { address: poolKeys.vault1.toBase58(), programId: poolKeys.token1Program.toBase58(), mint: poolKeys.token1Mint.toBase58(), owner: poolKeys.authority.toBase58(), amountRaw: '36000000000', initialized: true, frozen: false, delegate: null, closeAuthority: null },
  ],
  lp: {
    mint: poolKeys.lpMint.toBase58(), account: poolKeys.issuerLpAccount.toBase58(), owner: payer,
    mintAuthority: poolKeys.authority.toBase58(), freezeAuthority: null, decimals: 9,
    supplyRaw: '1341640686', balanceRaw: '1341640686', accountingSupplyRaw: '1341640786',
    initialized: true, frozen: false, delegate: null, closeAuthority: null,
  },
  issuerTokenBalanceRaw: '3563994000000', recipientTokenBalanceRaw: '6000000', tokenSupplyRaw: '3600000000000',
  temporaryWrappedSolClosed: true, payerLamportsAfter: '263774920',
};

test('created-state verification accounts for the pool vault instead of requiring both-wallet totals', () => {
  assert.doesNotThrow(() => validateCreatedPoolState(finalState, journal));
  assert.equal(BigInt(finalState.issuerTokenBalanceRaw) + BigInt(finalState.recipientTokenBalanceRaw) + BigInt(finalState.vaults[1].amountRaw), BigInt(finalState.tokenSupplyRaw));
});

for (const [label, mutate] of [
  ['mainnet result', (s) => { s.network = 'mainnet-beta'; }],
  ['different pool', (s) => { s.poolId = other; }],
  ['different pool owner', (s) => { s.creator = other; }],
  ['different fee tier', (s) => { s.tradeFeeRate = '10000'; }],
  ['creator fee', (s) => { s.creatorFeeEnabled = true; }],
  ['redirected reserve vault', (s) => { s.vaults[1].owner = other; }],
  ['wrong reserve amount', (s) => { s.vaults[1].amountRaw = '36000000001'; }],
  ['reserve delegate', (s) => { s.vaults[1].delegate = other; }],
  ['LP tokens owned by someone else', (s) => { s.lp.owner = other; }],
  ['frozen LP account', (s) => { s.lp.frozen = true; }],
  ['delegated LP account', (s) => { s.lp.delegate = other; }],
  ['foreign LP close authority', (s) => { s.lp.closeAuthority = other; }],
  ['unexpected LP accounting', (s) => { s.lp.accountingSupplyRaw = '1341640787'; }],
  ['old issuer balance', (s) => { s.issuerTokenBalanceRaw = '3599994000000'; }],
  ['changed recipient balance', (s) => { s.recipientTokenBalanceRaw = '6000001'; }],
  ['changed supply', (s) => { s.tokenSupplyRaw = '3600000000001'; }],
  ['unclosed temporary account', (s) => { s.temporaryWrappedSolClosed = false; }],
  ['unexplained additional debit', (s) => { s.payerLamportsAfter = '263774919'; }],
]) {
  test(`created-state verification rejects ${label}`, () => {
    const changed = structuredClone(finalState);
    mutate(changed);
    assert.throws(() => validateCreatedPoolState(changed, journal));
  });
}

test('missing send authorization and unrelated flags stop before any creation work', async () => {
  for (const args of [
    ['create'], ['create', '--mainnet'], ['create', '--send-devnet', '--mainnet'],
    ['create', '--send-devnet', '--url=https://example.com'],
    ['create', '--send-devnet', '--wallet=other.json'],
    ['create', '--send-devnet', '--send-devnet'], ['swap', '--send-devnet'],
  ]) await assert.rejects(async () => main(args));
});
