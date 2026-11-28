import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PublicKey, SystemProgram, SystemInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, NATIVE_MINT, createCloseAccountInstruction, createApproveInstruction } from '@solana/spl-token';
import {
  WITHDRAW_LP_RAW, quoteWithdrawal, validateWithdrawalConfig, validateWithdrawalBudget,
  validateWithdrawalState, validateWithdrawalTransition, buildUnsignedWithdrawalTransaction,
  validateWithdrawalInstructions, withdrawalDecision, main,
} from '../pool-withdraw-devnet.mjs';

const config = JSON.parse(await fs.readFile(new URL('../pool-withdraw-config.json', import.meta.url), 'utf8'));
const payer = new PublicKey('7BskwAmrZY57pMbaAkeLYfpd3o63TCEETMgtq1b84RLY');
const other = new PublicKey('9o7xP6tgeBoT3xi4WeUDZCDfRQtMXoVZQmfUVTjopMTf');
const rent = 2_039_280;
const before = {
  network: 'devnet', genesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  poolId: 'CSyvtBVEvL59JQDdThiY9oLjqiMh1KYEMeqHoU6AW8dd', creatorFeeEnabled: false,
  payerLamports: '263764421', issuerTokenBalanceRaw: '3563994000000', recipientTokenBalanceRaw: '6000000',
  tokenSupplyRaw: '3600000000000', vault0AmountRaw: '50000499', vault1AmountRaw: '36000000000',
  protocolFees0Raw: '30', protocolFees1Raw: '21503', fundFees0Raw: '10', fundFees1Raw: '7167',
  creatorFees0Raw: '0', creatorFees1Raw: '0', lpSupplyRaw: '1341640686', lpBalanceRaw: '1341640686',
  lpAccountingSupplyRaw: '1341640786',
};
const after = {
  ...before, payerLamports: '264259425', issuerTokenBalanceRaw: '3564353999663',
  vault0AmountRaw: '49500495', vault1AmountRaw: '35640000337', lpSupplyRaw: '1328224280', lpBalanceRaw: '1328224280',
  lpAccountingSupplyRaw: '1328224380', temporaryWrappedSolClosed: true,
};
const expectedQuote = { lpAmountRaw: '13416406', output0Raw: '500004', output1Raw: '359999663', min0Raw: '497504', min1Raw: '358199665' };

test('withdrawal configuration authorizes exactly the selected one-percent redemption', () => {
  assert.doesNotThrow(() => validateWithdrawalConfig(config));
  assert.equal(WITHDRAW_LP_RAW, 13_416_406n);
  assert.equal(WITHDRAW_LP_RAW, 1_341_640_686n / 100n);
  assert.equal(config.lpAmountRaw, '13416406');
  assert.equal(config.slippageBps, 50);
});

for (const [label, mutate] of [
  ['mainnet', c => { c.network = 'mainnet-beta'; }],
  ['alternate RPC', c => { c.rpcUrl = 'https://api.mainnet-beta.solana.com'; }],
  ['different genesis', c => { c.expectedGenesisHash = 'wrong-network'; }],
  ['different payer', c => { c.owner = other.toBase58(); }],
  ['different pool', c => { c.poolId = other.toBase58(); }],
  ['larger LP redemption', c => { c.lpAmountRaw = '13416407'; }],
  ['full LP redemption', c => { c.lpAmountRaw = '1341640686'; }],
  ['numeric amount', c => { c.lpAmountRaw = 13416406; }],
  ['greater slippage', c => { c.slippageBps = 51; }],
  ['raised peak budget', c => { c.budget.maximumPeakDebitLamports = '10000001'; }],
  ['reduced minimum balance', c => { c.budget.minimumRemainingLamports = '199999999'; }],
  ['missing withdrawal authorization', c => { c.authorization.devnetSmallWithdrawalAuthorized = false; }],
  ['missing required protocol burn authorization', c => { c.authorization.protocolRequiredLpBurnAuthorized = false; }],
  ...['additionalLpBurnOrLockAuthorized', 'closeLpAccountAuthorized', 'fullWithdrawalAuthorized', 'swapsAuthorized', 'realMoneySpendingAuthorized', 'mainnetCreationAuthorized', 'financialCommitmentsAuthorized']
    .map(key => [key, c => { c.authorization[key] = true; }]),
]) test(`withdrawal configuration rejects ${label}`, () => {
  const changed = structuredClone(config); mutate(changed);
  assert.throws(() => validateWithdrawalConfig(changed));
});

test('quote uses net reserves and accounting LP denominator with floor outputs', () => {
  assert.deepEqual(quoteWithdrawal(before), expectedQuote);
  const lp = WITHDRAW_LP_RAW, accounting = BigInt(before.lpAccountingSupplyRaw);
  const net0 = BigInt(before.vault0AmountRaw) - 30n - 10n;
  const net1 = BigInt(before.vault1AmountRaw) - 21_503n - 7_167n;
  for (const [net, output] of [[net0, 500_004n], [net1, 359_999_663n]]) {
    assert(output * accounting <= lp * net);
    assert((output + 1n) * accounting > lp * net);
  }
});

test('withdrawal quote protects both assets with strict fifty-basis-point minima', () => {
  const quote = quoteWithdrawal(before);
  for (const side of [0, 1]) {
    const minimum = BigInt(quote[`min${side}Raw`]), output = BigInt(quote[`output${side}Raw`]);
    assert(minimum * 10_000n >= output * 9_950n);
    assert((minimum - 1n) * 10_000n < output * 9_950n);
  }
});

test('new withdrawal rejects a minted-supply denominator or an already redeemed baseline', () => {
  assert.throws(() => quoteWithdrawal({ ...before, lpAccountingSupplyRaw: before.lpSupplyRaw }));
  assert.throws(() => quoteWithdrawal(after));
  assert.throws(() => validateWithdrawalState({ ...before, creatorFeeEnabled: undefined }));
});

test('withdrawal budget accepts the exact peak and reserve limits plus a refunded withdrawal credit', () => {
  assert.doesNotThrow(() => validateWithdrawalBudget({ initialLamports: 210_000_000n, currentLamports: 210_000_000n, peakAdditionalDebitLamports: 10_000_000n }));
  assert.doesNotThrow(() => validateWithdrawalBudget({ initialLamports: before.payerLamports, currentLamports: after.payerLamports }));
});

for (const [label, args] of [
  ['one lamport above peak budget', { initialLamports: 220_000_000n, currentLamports: 220_000_000n, peakAdditionalDebitLamports: 10_000_001n }],
  ['one lamport below remaining reserve', { initialLamports: 205_000_000n, currentLamports: 205_000_000n, peakAdditionalDebitLamports: 5_000_001n }],
  ['earlier debit plus rent exceeds budget', { initialLamports: 220_000_000n, currentLamports: 215_000_000n, peakAdditionalDebitLamports: 5_000_001n }],
  ['negative temporary debit', { initialLamports: 220_000_000n, currentLamports: 220_000_000n, peakAdditionalDebitLamports: -1n }],
  ['unsafe numeric balance', { initialLamports: 2 ** 53, currentLamports: 220_000_000n }],
]) test(`withdrawal budget rejects ${label}`, () => { assert.throws(() => validateWithdrawalBudget(args)); });

test('withdrawal transition reconciles both returns, exact LP burn and one network fee', () => {
  assert.doesNotThrow(() => validateWithdrawalTransition(before, after, { quote: expectedQuote, networkFeeLamports: 5000n }));
  assert.equal(BigInt(before.lpBalanceRaw) - BigInt(after.lpBalanceRaw), WITHDRAW_LP_RAW);
  assert.equal(BigInt(before.lpSupplyRaw) - BigInt(after.lpSupplyRaw), WITHDRAW_LP_RAW);
  assert.equal(BigInt(before.lpAccountingSupplyRaw) - BigInt(after.lpAccountingSupplyRaw), WITHDRAW_LP_RAW);
  assert.equal(BigInt(after.lpAccountingSupplyRaw) - BigInt(after.lpSupplyRaw), 100n);
  assert.equal(BigInt(after.issuerTokenBalanceRaw) + BigInt(after.recipientTokenBalanceRaw) + BigInt(after.vault1AmountRaw), BigInt(after.tokenSupplyRaw));
});

for (const [label, mutate] of [
  ['different network', s => { s.genesisHash = 'wrong-network'; }],
  ['different pool', s => { s.poolId = other.toBase58(); }],
  ['extra LP burn', s => { s.lpBalanceRaw = '1328224279'; }],
  ['incorrect LP supply', s => { s.lpSupplyRaw = '1328224279'; }],
  ['lost accounting minimum', s => { s.lpAccountingSupplyRaw = '1328224280'; }],
  ['incorrect payer credit', s => { s.payerLamports = '264259424'; }],
  ['missing Servo return', s => { s.issuerTokenBalanceRaw = '3564353999662'; }],
  ['wrong WSOL vault debit', s => { s.vault0AmountRaw = '49500494'; }],
  ['wrong Servo vault debit', s => { s.vault1AmountRaw = '35640000336'; }],
  ['changed protocol fee balance', s => { s.protocolFees0Raw = '29'; }],
  ['changed fund fee balance', s => { s.fundFees1Raw = '7166'; }],
  ['creator fee enabled', s => { s.creatorFeeEnabled = true; }],
  ['creator fee accrued', s => { s.creatorFees1Raw = '1'; }],
  ['changed recipient', s => { s.recipientTokenBalanceRaw = '6000001'; }],
  ['changed token supply', s => { s.tokenSupplyRaw = '3600000000001'; }],
  ['temporary account left open', s => { s.temporaryWrappedSolClosed = false; }],
]) test(`withdrawal transition rejects ${label}`, () => {
  const changed = structuredClone(after); mutate(changed);
  assert.throws(() => validateWithdrawalTransition(before, changed, { quote: expectedQuote, networkFeeLamports: 5000n }));
});

test('withdrawal transition rejects forged LP, slippage or output quote', () => {
  for (const [field, value] of [['lpAmountRaw', '13416407'], ['min0Raw', '1'], ['min1Raw', '1'], ['output1Raw', '359999664']]) {
    assert.throws(() => validateWithdrawalTransition(before, after, { quote: { ...expectedQuote, [field]: value }, networkFeeLamports: 5000n }));
  }
  assert.throws(() => validateWithdrawalTransition(before, { ...after, payerLamports: '264259426' }, { quote: expectedQuote, networkFeeLamports: 4999n }));
});

test('recorded attempts never become eligible for rebuilding or resubmission', () => {
  assert.equal(withdrawalDecision({ attempt: null }), 'prepare');
  const attempt = { signature: 'recorded', lastValidBlockHeight: 100 };
  for (const status of ['signed-recorded', 'submitted', 'uncertain', 'finalized', 'verified']) {
    for (const blockHeight of [99, 100, 101]) assert.notEqual(withdrawalDecision({ attempt: { ...attempt, status }, signatureStatus: null, blockHeight }), 'prepare');
  }
  assert.equal(withdrawalDecision({ attempt, signatureStatus: { confirmationStatus: 'finalized', err: null } }), 'verify-finalized');
  assert.equal(withdrawalDecision({ attempt, signatureStatus: { confirmationStatus: 'confirmed', err: null } }), 'wait');
  assert.equal(withdrawalDecision({ attempt, signatureStatus: { confirmationStatus: 'finalized', err: { InstructionError: [4, 'failed'] } } }), 'manual-review');
  assert.equal(withdrawalDecision({ attempt: {}, signatureStatus: null }), 'manual-review');
});

const fixture = { quote: expectedQuote, wrappedSolRentLamports: rent, recentBlockhash: '11111111111111111111111111111111', seed: 'withdraw-offline-test-fixture' };
async function rejectMutation(mutate) {
  const { transaction, addresses } = await buildUnsignedWithdrawalTransaction(fixture);
  await mutate(transaction, addresses);
  assert.throws(() => validateWithdrawalInstructions(transaction, fixture));
}

test('offline withdrawal funds only temporary rent and uses canonical fourteen accounts', async () => {
  const { transaction, addresses } = await buildUnsignedWithdrawalTransaction(fixture);
  assert.doesNotThrow(() => validateWithdrawalInstructions(transaction, fixture));
  assert.equal(transaction.instructions.length, 6);
  assert(transaction.feePayer.equals(payer));
  assert(transaction.signatures.every(s => s.signature === null));
  const create = SystemInstruction.decodeCreateWithSeed(transaction.instructions[2]);
  assert.equal(BigInt(create.lamports), BigInt(rent));
  assert(create.programId.equals(TOKEN_PROGRAM_ID));
  const ix = transaction.instructions[4];
  assert.equal(ix.keys.length, 14);
  assert.deepEqual(ix.data.subarray(0, 8), Buffer.from([183, 18, 70, 156, 148, 109, 161, 34]));
  assert.equal(ix.data.readBigUInt64LE(8), 13_416_406n);
  assert.equal(ix.data.readBigUInt64LE(16), 497_504n);
  assert.equal(ix.data.readBigUInt64LE(24), 358_199_665n);
  assert(ix.keys[3].pubkey.equals(addresses.issuerLpAccount));
  assert(ix.keys[4].pubkey.equals(addresses.wrappedSolAccount));
  assert(ix.keys[5].pubkey.equals(addresses.issuerServoAccount));
  assert(ix.keys[10].pubkey.equals(NATIVE_MINT));
  assert.equal(ix.keys[13].pubkey.toBase58(), 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  assert(transaction.instructions[5].keys[1].pubkey.equals(payer));
});

for (const [label, position] of [
  ['owner', 0], ['authority', 1], ['pool', 2], ['LP burn source', 3], ['WSOL recipient', 4], ['Servo recipient', 5],
  ['WSOL vault', 6], ['Servo vault', 7], ['classic token program', 8], ['Token-2022 program', 9],
  ['WSOL mint', 10], ['Servo mint', 11], ['LP mint', 12], ['memo program', 13],
]) test(`withdrawal guard rejects substituted ${label}`, async () => {
  await rejectMutation(tx => { tx.instructions[4].keys[position].pubkey = other; });
});

test('withdrawal guard rejects a mainnet program, altered privileges or alternate discriminator', async () => {
  await rejectMutation(tx => { tx.instructions[4].programId = new PublicKey('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'); });
  await rejectMutation(tx => { tx.instructions[4].keys[1].isSigner = true; });
  await rejectMutation(tx => { tx.instructions[4].keys[13].isWritable = true; });
  await rejectMutation(tx => { tx.instructions[4].data[0] ^= 1; });
});

test('withdrawal guard rejects a full or excess LP redemption and weakened minimum returns', async () => {
  await rejectMutation(tx => { tx.instructions[4].data.writeBigUInt64LE(1_341_640_686n, 8); });
  await rejectMutation(tx => { tx.instructions[4].data.writeBigUInt64LE(13_416_407n, 8); });
  await rejectMutation(tx => { tx.instructions[4].data.writeBigUInt64LE(1n, 16); });
  await rejectMutation(tx => { tx.instructions[4].data.writeBigUInt64LE(1n, 24); });
});

test('withdrawal guard rejects native funding beyond rent and redirected refund or closing authority', async () => {
  await rejectMutation(tx => {
    const decoded = SystemInstruction.decodeCreateWithSeed(tx.instructions[2]);
    tx.instructions[2] = SystemProgram.createAccountWithSeed({ ...decoded, lamports: decoded.lamports + 1 });
  });
  await rejectMutation((tx, addresses) => { tx.instructions[5] = createCloseAccountInstruction(addresses.wrappedSolAccount, other, payer, [], TOKEN_PROGRAM_ID); });
  await rejectMutation((tx, addresses) => { tx.instructions[5] = createCloseAccountInstruction(addresses.wrappedSolAccount, payer, other, [], TOKEN_PROGRAM_ID); });
});

test('withdrawal guard rejects unrelated payments, LP delegates, extra withdrawals and priority fees', async () => {
  await rejectMutation(tx => { tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: other, lamports: 1 })); });
  await rejectMutation((tx, addresses) => { tx.add(createApproveInstruction(addresses.issuerLpAccount, other, payer, 1n, [], TOKEN_PROGRAM_ID)); });
  await rejectMutation(tx => { tx.add(tx.instructions[4]); });
  await rejectMutation(tx => { tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1n })); });
});

test('withdrawal guard rejects a different fee payer or preexisting signature', async () => {
  await rejectMutation(tx => { tx.feePayer = other; });
  await rejectMutation(tx => { tx.signatures = [{ publicKey: payer, signature: Buffer.alloc(64, 1) }]; });
});

test('withdrawal CLI rejects missing send permission and extra actions before runtime work', async () => {
  for (const args of [
    ['withdraw'], ['withdraw', '--mainnet'], ['withdraw', '--send-devnet', '--mainnet'],
    ['withdraw', '--send-devnet', '--amount=all'], ['withdraw', '--send-devnet', '--wallet=other.json'],
    ['withdraw', '--send-devnet', '--send-devnet'], ['trade', '--send-devnet'], ['burn', '--send-devnet'],
  ]) await assert.rejects(async () => main(args));
});
