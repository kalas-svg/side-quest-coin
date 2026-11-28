import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PublicKey, SystemProgram, SystemInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, NATIVE_MINT, createCloseAccountInstruction, createApproveInstruction, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import {
  validateTradeConfig, quoteExactInput, validateTradeBudget, tradeDecision,
  buildUnsignedTradeTransaction, validateTradeInstructions, validateTradeTransition, main,
} from '../pool-trade-devnet.mjs';

const config = JSON.parse(await fs.readFile(new URL('../pool-trade-config.json', import.meta.url), 'utf8'));
const payer = new PublicKey('7BskwAmrZY57pMbaAkeLYfpd3o63TCEETMgtq1b84RLY');
const other = new PublicKey('9o7xP6tgeBoT3xi4WeUDZCDfRQtMXoVZQmfUVTjopMTf');
const rent = 2_039_280;
const buyAmount = 100_000n;
const boughtAmount = 71_677_004n;

test('trade configuration pins the authorized tiny devnet round trip', () => {
  assert.doesNotThrow(() => validateTradeConfig(config));
  assert.equal(config.rpcUrl, 'https://api.devnet.solana.com');
  assert.equal(config.expectedGenesisHash, 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
  assert.equal(config.buyInputLamports, '100000');
  assert.equal(config.slippageBps, 50);
});

for (const [label, mutate] of [
  ['mainnet', c => { c.network = 'mainnet-beta'; }],
  ['different RPC', c => { c.rpcUrl = 'https://api.mainnet-beta.solana.com'; }],
  ['different genesis', c => { c.expectedGenesisHash = 'unexpected-network'; }],
  ['different payer', c => { c.owner = other.toBase58(); }],
  ['different pool', c => { c.poolId = other.toBase58(); }],
  ['larger buy', c => { c.buyInputLamports = '100001'; }],
  ['numeric buy', c => { c.buyInputLamports = 100000; }],
  ['greater slippage', c => { c.slippageBps = 51; }],
  ['raised debit budget', c => { c.budget.maximumTotalDebitLamports = '10000001'; }],
  ['lower remaining reserve', c => { c.budget.minimumRemainingLamports = '199999999'; }],
  ['missing trade authorization', c => { c.authorization.devnetTradesAuthorized = false; }],
  ...['realMoneySpendingAuthorized', 'mainnetCreationAuthorized', 'financialCommitmentsAuthorized', 'liquidityRemovalAuthorized', 'lpLockOrBurnAuthorized']
    .map(key => [key, c => { c.authorization[key] = true; }]),
]) {
  test(`trade configuration rejects ${label}`, () => {
    const changed = structuredClone(config);
    mutate(changed);
    assert.throws(() => validateTradeConfig(changed));
  });
}

test('trade CLI rejects missing send flag and unrelated actions before runtime work', async () => {
  for (const args of [
    ['trade'], ['trade', '--mainnet'], ['trade', '--send-devnet', '--mainnet'],
    ['trade', '--send-devnet', '--wallet=other.json'],
    ['trade', '--send-devnet', '--amount=1'], ['remove-liquidity', '--send-devnet'],
    ['swap', '--send-devnet'], ['trade', '--send-devnet', '--send-devnet'],
  ]) await assert.rejects(async () => main(args));
});

const buyQuoteArgs = { amountIn: buyAmount, inputReserve: 50_000_000n, outputReserve: 36_000_000_000n };
const buyQuote = quoteExactInput(buyQuoteArgs);
const sellQuoteArgs = { amountIn: boughtAmount, inputReserve: 35_928_322_996n, outputReserve: 50_099_960n };
const sellQuote = quoteExactInput(sellQuoteArgs);

test('buy quote independently matches on-chain integer rounding and fee shares', () => {
  assert.deepEqual(buyQuote, {
    amountInRaw: '100000', outputRaw: '71677004', minOutRaw: '71318619',
    tradeFeeRaw: '250', protocolFeeRaw: '30', fundFeeRaw: '10', creatorFeeRaw: '0',
  });
});

test('sell quote uses pricing reserves after excluding accrued protocol and fund fees', () => {
  assert.deepEqual(sellQuote, {
    amountInRaw: '71677004', outputRaw: '99501', minOutRaw: '99004',
    tradeFeeRaw: '179193', protocolFeeRaw: '21503', fundFeeRaw: '7167', creatorFeeRaw: '0',
  });
});

test('fractional trading fee rounds up and the output rounds down', () => {
  const q = quoteExactInput({ amountIn: 401n, inputReserve: 1_000_000n, outputReserve: 1_000_000n });
  assert.equal(q.tradeFeeRaw, '2');
  assert.equal(q.outputRaw, '398');
});

test('minimum output permits at most exactly fifty basis points including integer rounding', () => {
  for (const quote of [buyQuote, sellQuote]) {
    const output = BigInt(quote.outputRaw), minimum = BigInt(quote.minOutRaw);
    assert(minimum * 10_000n >= output * 9_950n);
    assert((minimum - 1n) * 10_000n < output * 9_950n);
  }
});

for (const [label, patch] of [
  ['zero input', { amountIn: 0n }], ['negative input', { amountIn: -1n }],
  ['fractional input', { amountIn: 100000.5 }], ['unsafe numeric input', { amountIn: 2 ** 53 }],
  ['zero reserve', { inputReserve: 0n }], ['negative reserve', { outputReserve: -1n }],
  ['input consumed entirely by fees', { amountIn: 1n }],
  ['changed trade fee', { tradeFeeRate: '2501' }],
  ['changed protocol fee share', { protocolFeeRate: '120001' }],
  ['changed fund fee share', { fundFeeRate: '40001' }],
]) {
  test(`quote rejects ${label}`, () => {
    assert.throws(() => quoteExactInput({ ...buyQuoteArgs, ...patch }));
  });
}

test('trade budget accepts the exact debit limit and minimum remaining balance', () => {
  assert.doesNotThrow(() => validateTradeBudget({ initialLamports: 210_000_000n, currentLamports: 200_000_000n }));
  assert.doesNotThrow(() => validateTradeBudget({ initialLamports: 212_000_000n, currentLamports: 204_000_000n, peakAdditionalDebitLamports: 2_000_000n }));
});

for (const [label, args] of [
  ['one lamport over budget', { initialLamports: 210_000_001n, currentLamports: 200_000_000n }],
  ['one lamport below reserve', { initialLamports: 205_000_000n, currentLamports: 199_999_999n }],
  ['temporary rent exceeding budget', { initialLamports: 212_000_000n, currentLamports: 204_000_000n, peakAdditionalDebitLamports: 2_000_001n }],
  ['temporary rent exhausting reserve', { initialLamports: 205_000_000n, currentLamports: 201_000_000n, peakAdditionalDebitLamports: 1_000_001n }],
  ['negative temporary debit', { initialLamports: 263_774_920n, currentLamports: 263_774_920n, peakAdditionalDebitLamports: -1n }],
]) test(`trade budget rejects ${label}`, () => { assert.throws(() => validateTradeBudget(args)); });

test('only a leg without a recorded attempt may prepare a transaction', () => {
  assert.equal(tradeDecision({ leg: null }), 'prepare');
  for (const status of ['signed-recorded', 'submitted', 'uncertain', 'finalized', 'verified']) {
    for (const blockHeight of [99, 100, 101]) {
      assert.notEqual(tradeDecision({ leg: { signature: 'recorded', lastValidBlockHeight: 100, status }, signatureStatus: null, blockHeight }), 'prepare');
    }
  }
});

test('recorded signatures reconcile without submitting again', () => {
  const leg = { signature: 'recorded', lastValidBlockHeight: 100 };
  assert.equal(tradeDecision({ leg, signatureStatus: { confirmationStatus: 'finalized', err: null } }), 'verify-finalized');
  assert.equal(tradeDecision({ leg, signatureStatus: { confirmationStatus: 'confirmed', err: null } }), 'wait');
  assert.equal(tradeDecision({ leg, signatureStatus: { confirmationStatus: 'finalized', err: { InstructionError: [4, 'error'] } } }), 'manual-review');
  assert.equal(tradeDecision({ leg, signatureStatus: null, blockHeight: 101 }), 'manual-review');
  assert.equal(tradeDecision({ leg: {}, signatureStatus: null }), 'manual-review');
  assert.notEqual(tradeDecision({ leg: false, signatureStatus: null }), 'prepare');
});

const stateBefore = {
  network: 'devnet', genesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  poolId: 'CSyvtBVEvL59JQDdThiY9oLjqiMh1KYEMeqHoU6AW8dd', creatorFeeEnabled: false,
  payerLamports: '263774920', issuerTokenBalanceRaw: '3563994000000', recipientTokenBalanceRaw: '6000000',
  tokenSupplyRaw: '3600000000000', vault0AmountRaw: '50000000', vault1AmountRaw: '36000000000',
  protocolFees0Raw: '0', protocolFees1Raw: '0', fundFees0Raw: '0', fundFees1Raw: '0', creatorFees0Raw: '0', creatorFees1Raw: '0',
  lpSupplyRaw: '1341640686', lpBalanceRaw: '1341640686', lpAccountingSupplyRaw: '1341640786',
};
const stateBought = {
  ...stateBefore, payerLamports: '263669920', issuerTokenBalanceRaw: '3564065677004',
  vault0AmountRaw: '50100000', vault1AmountRaw: '35928322996', protocolFees0Raw: '30', fundFees0Raw: '10',
  temporaryWrappedSolClosed: true,
};
const stateSold = {
  ...stateBought, payerLamports: '263764421', issuerTokenBalanceRaw: '3563994000000',
  vault0AmountRaw: '50000499', vault1AmountRaw: '36000000000', protocolFees1Raw: '21503', fundFees1Raw: '7167',
};

test('buy transition reconciles exact debit, acquired Servo, physical reserves and fee counters', () => {
  assert.equal(validateTradeTransition(stateBefore, stateBought, { direction: 'buy', amountInRaw: buyAmount, quote: buyQuote, networkFeeLamports: 5000n }).actualOutputRaw, '71677004');
});

test('transition rejects a forged slippage minimum or fee quote even when balances are correct', () => {
  for (const [field, value] of [['minOutRaw', '1'], ['tradeFeeRaw', '249'], ['creatorFeeRaw', '1']]) {
    const quote = { ...buyQuote, [field]: value };
    assert.throws(() => validateTradeTransition(stateBefore, stateBought, { direction: 'buy', amountInRaw: buyAmount, quote, networkFeeLamports: 5000n }));
  }
  assert.throws(() => validateTradeTransition(stateBefore, { ...stateBought, payerLamports: '263669921' },
    { direction: 'buy', amountInRaw: buyAmount, quote: buyQuote, networkFeeLamports: 4999n }));
});

test('sell transition spends exactly the bought Servo and preserves LP balances and supply', () => {
  assert.equal(validateTradeTransition(stateBought, stateSold, { direction: 'sell', amountInRaw: boughtAmount, quote: sellQuote, networkFeeLamports: 5000n }).actualOutputRaw, '99501');
  assert.equal(BigInt(stateBefore.payerLamports) - BigInt(stateSold.payerLamports), 10_499n);
});

for (const [label, mutate] of [
  ['different network', s => { s.genesisHash = 'wrong-network'; }],
  ['LP token loss', s => { s.lpBalanceRaw = '1341640685'; }],
  ['LP minting', s => { s.lpSupplyRaw = '1341640687'; }],
  ['LP accounting change', s => { s.lpAccountingSupplyRaw = '1341640787'; }],
  ['changed recipient', s => { s.recipientTokenBalanceRaw = '6000001'; }],
  ['changed supply', s => { s.tokenSupplyRaw = '3600000000001'; }],
  ['creator fee enabled', s => { s.creatorFeeEnabled = true; }],
  ['creator fee accrued', s => { s.creatorFees1Raw = '1'; }],
  ['missing bought token unit', s => { s.issuerTokenBalanceRaw = '3564065677003'; }],
  ['extra payer debit', s => { s.payerLamports = '263669919'; }],
  ['protocol fee counted twice', s => { s.vault0AmountRaw = '50099970'; }],
  ['incorrect fee side', s => { s.protocolFees0Raw = '0'; s.protocolFees1Raw = '30'; }],
  ['unclosed wrapped SOL', s => { s.temporaryWrappedSolClosed = false; }],
]) {
  test(`buy transition rejects ${label}`, () => {
    const changed = structuredClone(stateBought);
    mutate(changed);
    assert.throws(() => validateTradeTransition(stateBefore, changed, { direction: 'buy', amountInRaw: buyAmount, quote: buyQuote, networkFeeLamports: 5000n }));
  });
}

const fixture = direction => ({
  direction, amountInRaw: direction === 'buy' ? buyAmount : boughtAmount,
  minOutRaw: direction === 'buy' ? 71_318_619n : 99_004n,
  wrappedSolRentLamports: rent, recentBlockhash: '11111111111111111111111111111111', seed: 'trade-guard-offline-fixture',
});
async function rejectInstructionMutation(mutate, direction = 'buy') {
  const options = fixture(direction), { transaction, addresses } = await buildUnsignedTradeTransaction(options);
  await mutate(transaction, addresses);
  assert.throws(() => validateTradeInstructions(transaction, options));
}

for (const direction of ['buy', 'sell']) test(`offline ${direction} wraps only the reviewed amount and rent, swaps exact input and refunds the owner`, async () => {
  const options = fixture(direction), { transaction, addresses } = await buildUnsignedTradeTransaction(options);
  assert.doesNotThrow(() => validateTradeInstructions(transaction, options));
  assert.equal(transaction.instructions.length, 6);
  assert(transaction.feePayer.equals(payer));
  assert(transaction.signatures.every(s => s.signature === null));
  const create = SystemInstruction.decodeCreateWithSeed(transaction.instructions[2]);
  assert.equal(BigInt(create.lamports), BigInt(rent) + (direction === 'buy' ? buyAmount : 0n));
  const swap = transaction.instructions[4];
  assert.deepEqual(swap.data.subarray(0, 8), Buffer.from([143, 190, 90, 218, 196, 30, 51, 222]));
  assert.equal(swap.data.readBigUInt64LE(8), options.amountInRaw);
  assert.equal(swap.data.readBigUInt64LE(16), options.minOutRaw);
  assert(swap.keys[4].pubkey.equals(direction === 'buy' ? addresses.wrappedSolAccount : addresses.issuerServoAccount));
  assert(swap.keys[5].pubkey.equals(direction === 'buy' ? addresses.issuerServoAccount : addresses.wrappedSolAccount));
  assert(swap.keys[10].pubkey.equals(direction === 'buy' ? NATIVE_MINT : addresses.servoMint));
  assert(swap.keys[11].pubkey.equals(direction === 'buy' ? addresses.servoMint : NATIVE_MINT));
  assert(transaction.instructions[5].keys[1].pubkey.equals(payer));
});

for (const [label, position] of [
  ['payer', 0], ['authority', 1], ['config', 2], ['pool', 3], ['source', 4], ['destination', 5],
  ['input vault', 6], ['output vault', 7], ['input token program', 8], ['output token program', 9],
  ['input mint', 10], ['output mint', 11], ['observation', 12],
]) test(`swap guard rejects substituted ${label}`, async () => {
  await rejectInstructionMutation(tx => { tx.instructions[4].keys[position].pubkey = other; });
});

test('swap guard rejects mainnet or alternate program and extra signer or writable permissions', async () => {
  await rejectInstructionMutation(tx => { tx.instructions[4].programId = new PublicKey('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'); });
  await rejectInstructionMutation(tx => { tx.instructions[4].keys[2].isSigner = true; });
  await rejectInstructionMutation(tx => { tx.instructions[4].keys[1].isWritable = true; });
});

test('swap guard rejects changed quantities and any alternate instruction discriminator', async () => {
  await rejectInstructionMutation(tx => { tx.instructions[4].data.writeBigUInt64LE(buyAmount + 1n, 8); });
  await rejectInstructionMutation(tx => { tx.instructions[4].data.writeBigUInt64LE(1n, 16); });
  await rejectInstructionMutation(tx => { tx.instructions[4].data[0] ^= 1; });
});

test('swap guard rejects overfunded wrapped SOL or a refund to another owner', async () => {
  await rejectInstructionMutation(tx => {
    const decoded = SystemInstruction.decodeCreateWithSeed(tx.instructions[2]);
    tx.instructions[2] = SystemProgram.createAccountWithSeed({ ...decoded, lamports: decoded.lamports + 1 });
  });
  await rejectInstructionMutation((tx, addresses) => {
    tx.instructions[5] = createCloseAccountInstruction(addresses.wrappedSolAccount, other, payer, [], TOKEN_PROGRAM_ID);
  });
});

test('swap guard rejects additional payments, delegate permissions, priority fees and duplicated swaps', async () => {
  await rejectInstructionMutation(tx => { tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: other, lamports: 1 })); });
  await rejectInstructionMutation((tx, addresses) => { tx.add(createApproveInstruction(addresses.issuerServoAccount, other, payer, 1n, [], TOKEN_2022_PROGRAM_ID)); });
  await rejectInstructionMutation(tx => { tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1n })); });
  await rejectInstructionMutation(tx => { tx.add(tx.instructions[4]); });
});

test('swap guard rejects a wrong payer or existing signature without signing anything', async () => {
  await rejectInstructionMutation(tx => { tx.feePayer = other; });
  await rejectInstructionMutation(tx => { tx.signatures = [{ publicKey: payer, signature: Buffer.alloc(64, 1) }]; });
});
