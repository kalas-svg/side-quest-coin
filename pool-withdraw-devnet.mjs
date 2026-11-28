#!/usr/bin/env node
/** One explicitly selected small withdrawal from the existing devnet pool. */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, createPublicKey, verify as verifyEd25519, randomBytes } from 'node:crypto';
import { Connection, PublicKey, Transaction, TransactionMessage, VersionedTransaction, SystemProgram, SystemInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, NATIVE_MINT, createInitializeAccount3Instruction, createCloseAccountInstruction } from '@solana/spl-token';
import { DEVNET_RPC, DEVNET_GENESIS, POOL_PROGRAM, PRACTICE_PAYER, derivePoolAddresses, isClosedSimulationAccount } from './pool-devnet.mjs';
import { EXPECTED_POOL_ID, readPublicJson, writePublicJson, withPracticeLock, loadPracticePayer, waitForFinalizedSignature, validateMessageIntegrity } from './pool-create-devnet.mjs';
import { readPoolOperationState, parsePoolOperationState } from './pool-trade-devnet.mjs';
import { base58 } from './devnet.mjs';

export const WITHDRAW_LP_RAW = 13_416_406n;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const JOURNAL = path.join(ROOT, 'pool-withdraw-session.json'), REPORT = path.join(ROOT, 'pool-withdraw-report.json');
const FINALIZED = 'finalized', UNITS = 200_000, MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const assert = (value, message) => { if (!value) throw new Error(message); };
const hash = (value) => createHash('sha256').update(value).digest('hex');
const disc = (value) => createHash('sha256').update(value).digest().subarray(0, 8);
const txLink = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
const address = (value) => typeof value === 'string' ? value : value?.toBase58?.();
function integer(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  throw new Error('Withdrawal amounts and balances must be exact integers.');
}
export function validateWithdrawalConfig(config) {
  const expected = { version: 1, status: 'devnet-small-withdrawal-authorized', operation: 'withdraw-one-percent', network: 'devnet',
    rpcUrl: DEVNET_RPC, expectedGenesisHash: DEVNET_GENESIS, owner: PRACTICE_PAYER, poolId: EXPECTED_POOL_ID, lpAmountRaw: '13416406', slippageBps: 50,
    budget: { maximumPeakDebitLamports: '10000000', minimumRemainingLamports: '200000000' },
    authorization: { userInstruction: 'oki great. lets do it', devnetSmallWithdrawalAuthorized: true, protocolRequiredLpBurnAuthorized: true,
      additionalLpBurnOrLockAuthorized: false, closeLpAccountAuthorized: false, fullWithdrawalAuthorized: false, swapsAuthorized: false,
      realMoneySpendingAuthorized: false, mainnetCreationAuthorized: false, financialCommitmentsAuthorized: false } };
  const check = (actual, required) => { for (const [key, value] of Object.entries(required)) {
    if (value && typeof value === 'object') check(actual?.[key], value);
    else assert(actual?.[key] === value, `The selected devnet withdrawal setting changed: ${key}.`);
  } }; check(config, expected); return true;
}
export function validateWithdrawalState(state) {
  assert(state.network === 'devnet' && state.genesisHash === DEVNET_GENESIS && state.poolId === EXPECTED_POOL_ID && state.creatorFeeEnabled === false &&
    state.tokenSupplyRaw === '3600000000000' && state.recipientTokenBalanceRaw === '6000000' && state.creatorFees0Raw === '0' && state.creatorFees1Raw === '0' &&
    state.protocolFees0Raw === '30' && state.fundFees0Raw === '10' && state.protocolFees1Raw === '21503' && state.fundFees1Raw === '7167',
    'The selected pool, token supply, recipient, or accrued fee counters changed.');
  assert((state.lpSupplyRaw === '1341640686' && state.lpAccountingSupplyRaw === '1341640786') ||
    (state.lpSupplyRaw === '1328224280' && state.lpAccountingSupplyRaw === '1328224380'), 'The LP supply differs from the selected pre/post withdrawal amounts.');
  assert(state.lpBalanceRaw === state.lpSupplyRaw && integer(state.lpAccountingSupplyRaw) - integer(state.lpSupplyRaw) === 100n,
    'The issuer must retain all remaining unlocked LP units and the 100-unit accounting gap.');
  assert(integer(state.issuerTokenBalanceRaw) + integer(state.recipientTokenBalanceRaw) + integer(state.vault1AmountRaw) === 3600000000000n,
    'Servo balances do not conserve the selected supply.'); return true;
}
export function quoteWithdrawal(state) {
  validateWithdrawalState(state);
  assert(state.lpBalanceRaw === '1341640686' && WITHDRAW_LP_RAW === integer(state.lpBalanceRaw) / 100n &&
    state.vault0AmountRaw === '50000499' && state.vault1AmountRaw === '36000000000' && state.issuerTokenBalanceRaw === '3563994000000',
    'A new withdrawal requires the reviewed post-trade baseline and exactly one percent of its LP units.');
  const denominator = integer(state.lpAccountingSupplyRaw);
  const outputs = [0, 1].map((side) => (integer(state[`vault${side}AmountRaw`]) - integer(state[`protocolFees${side}Raw`]) - integer(state[`fundFees${side}Raw`])) * WITHDRAW_LP_RAW / denominator);
  return { lpAmountRaw: WITHDRAW_LP_RAW.toString(), output0Raw: outputs[0].toString(), output1Raw: outputs[1].toString(),
    min0Raw: ((outputs[0] * 9950n + 9999n) / 10000n).toString(), min1Raw: ((outputs[1] * 9950n + 9999n) / 10000n).toString() };
}
export function validateWithdrawalBudget({ initialLamports, currentLamports, peakAdditionalDebitLamports = 0 }) {
  const initial = integer(initialLamports), current = integer(currentLamports), peak = integer(peakAdditionalDebitLamports);
  assert(initial >= 200000000n && current >= 200000000n && peak >= 0n && current - peak >= 200000000n &&
    (initial > current ? initial - current : 0n) + peak <= 10000000n, 'The withdrawal must fit its 0.01 test-SOL peak budget and leave at least 0.20 test SOL.');
  return { netDebitLamports: initial - current, remainingLamports: current };
}
export function withdrawalDecision({ attempt, signatureStatus, blockHeight }) {
  if (attempt === null || attempt === undefined) return 'prepare';
  if (!attempt.signature || signatureStatus?.err) return 'manual-review';
  if (signatureStatus?.confirmationStatus === FINALIZED) return 'verify-finalized';
  if (!signatureStatus && Number.isSafeInteger(blockHeight) && blockHeight > attempt.lastValidBlockHeight) return 'manual-review';
  return 'wait';
}
function validateQuote(quote) {
  const expected = { lpAmountRaw: '13416406', output0Raw: '500004', output1Raw: '359999663', min0Raw: '497504', min1Raw: '358199665' };
  assert(Object.entries(expected).every(([key, value]) => quote?.[key] === value), 'The one-percent LP amount, reserve outputs, or strict 50-basis-point minima changed.');
}
export function validateWithdrawalTransition(before, after, { quote, networkFeeLamports }) {
  validateWithdrawalState(before); validateWithdrawalState(after); validateQuote(quote);
  assert(Object.entries(quoteWithdrawal(before)).every(([key, value]) => quote[key] === value) && integer(networkFeeLamports) === 5000n,
    'The withdrawal quote or network fee differs from the independent live-state calculation.');
  const output0 = integer(quote.output0Raw), output1 = integer(quote.output1Raw);
  const expected = { payerLamports: integer(before.payerLamports) + output0 - 5000n,
    issuerTokenBalanceRaw: integer(before.issuerTokenBalanceRaw) + output1, vault0AmountRaw: integer(before.vault0AmountRaw) - output0,
    vault1AmountRaw: integer(before.vault1AmountRaw) - output1, lpSupplyRaw: integer(before.lpSupplyRaw) - WITHDRAW_LP_RAW,
    lpBalanceRaw: integer(before.lpBalanceRaw) - WITHDRAW_LP_RAW, lpAccountingSupplyRaw: integer(before.lpAccountingSupplyRaw) - WITHDRAW_LP_RAW };
  for (const [key, value] of Object.entries(expected)) assert(integer(after[key]) === value, `The withdrawal ${key} differs from the exact quote and protocol-required LP redemption.`);
  assert(after.temporaryWrappedSolClosed === true, 'The temporary wrapped-SOL account was not closed and refunded.');
  return { returnedLamports: quote.output0Raw, returnedServoRaw: quote.output1Raw, redeemedLpRaw: WITHDRAW_LP_RAW.toString() };
}
function equalInstruction(actual, expected) {
  assert(address(actual.programId) === address(expected.programId) && Buffer.from(actual.data).equals(Buffer.from(expected.data)) &&
    actual.keys.length === expected.keys.length && actual.keys.every((key, index) => key.pubkey.equals(expected.keys[index].pubkey) &&
      key.isSigner === expected.keys[index].isSigner && key.isWritable === expected.keys[index].isWritable), 'A withdrawal program, account, quantity, owner, or refund destination was substituted.');
}
function withdrawAccounts(keys) {
  return [[keys.owner, true, false], [keys.authority, false, false], [keys.poolId, false, true], [keys.issuerLpAccount, false, true],
    [keys.wrappedSolAccount, false, true], [keys.issuerServoAccount, false, true], [keys.vault0, false, true], [keys.vault1, false, true],
    [TOKEN_PROGRAM_ID, false, false], [TOKEN_2022_PROGRAM_ID, false, false], [NATIVE_MINT, false, false], [keys.servoMint, false, false], [keys.lpMint, false, true], [MEMO, false, false]];
}
export function validateWithdrawalInstructions(transaction, { quote, wrappedSolRentLamports }) {
  validateQuote(quote); const rent = integer(wrappedSolRentLamports);
  assert(rent > 0n && rent <= 10000000n && address(transaction.feePayer) === PRACTICE_PAYER && transaction.signatures.every((item) => item.signature === null || item.signature.every((byte) => byte === 0)), 'The temporary rent, payer, or unsigned transaction changed.');
  const ix = transaction.instructions; assert(ix.length === 6, 'Only the six reviewed withdrawal instructions are permitted.');
  equalInstruction(ix[0], ComputeBudgetProgram.setComputeUnitLimit({ units: UNITS })); equalInstruction(ix[1], ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n }));
  let create; try { create = SystemInstruction.decodeCreateWithSeed(ix[2]); } catch { throw new Error('Only the reviewed temporary wrapped-SOL creation is permitted.'); }
  const keys = derivePoolAddresses(create.seed);
  equalInstruction(ix[2], SystemProgram.createAccountWithSeed({ fromPubkey: keys.owner, basePubkey: keys.owner, seed: create.seed, newAccountPubkey: keys.wrappedSolAccount, lamports: Number(rent), space: 165, programId: TOKEN_PROGRAM_ID }));
  equalInstruction(ix[3], createInitializeAccount3Instruction(keys.wrappedSolAccount, NATIVE_MINT, keys.owner, TOKEN_PROGRAM_ID));
  const data = Buffer.alloc(32); disc('global:withdraw').copy(data); data.writeBigUInt64LE(WITHDRAW_LP_RAW, 8); data.writeBigUInt64LE(integer(quote.min0Raw), 16); data.writeBigUInt64LE(integer(quote.min1Raw), 24);
  equalInstruction(ix[4], { programId: new PublicKey(POOL_PROGRAM), data, keys: withdrawAccounts(keys).map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })) });
  equalInstruction(ix[5], createCloseAccountInstruction(keys.wrappedSolAccount, keys.owner, keys.owner, [], TOKEN_PROGRAM_ID));
  const message = transaction.compileMessage(); assert(message.header.numRequiredSignatures === 1 && message.accountKeys[0].toBase58() === PRACTICE_PAYER, 'The withdrawal must have only the pinned payer signer.');
  return { lpAmountRaw: WITHDRAW_LP_RAW.toString(), temporaryWrappedSolAccount: keys.wrappedSolAccount.toBase58(), requiredSignatures: 1 };
}
export async function buildUnsignedWithdrawalTransaction({ quote, wrappedSolRentLamports, recentBlockhash, seed = randomBytes(16).toString('hex') }) {
  validateQuote(quote); const keys = derivePoolAddresses(seed), rent = integer(wrappedSolRentLamports);
  const { makeWithdrawCpmmInInstruction } = await import('@raydium-io/raydium-sdk-v2'); const { default: BN } = await import('bn.js');
  const withdraw = makeWithdrawCpmmInInstruction(new PublicKey(POOL_PROGRAM), keys.owner, keys.authority, keys.poolId, keys.issuerLpAccount,
    keys.wrappedSolAccount, keys.issuerServoAccount, keys.vault0, keys.vault1, NATIVE_MINT, keys.servoMint, keys.lpMint,
    new BN(WITHDRAW_LP_RAW.toString()), new BN(quote.min0Raw), new BN(quote.min1Raw));
  const transaction = new Transaction({ feePayer: keys.owner, recentBlockhash }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n }), SystemProgram.createAccountWithSeed({ fromPubkey: keys.owner, basePubkey: keys.owner,
      seed, newAccountPubkey: keys.wrappedSolAccount, lamports: Number(rent), space: 165, programId: TOKEN_PROGRAM_ID }),
    createInitializeAccount3Instruction(keys.wrappedSolAccount, NATIVE_MINT, keys.owner, TOKEN_PROGRAM_ID), withdraw,
    createCloseAccountInstruction(keys.wrappedSolAccount, keys.owner, keys.owner, [], TOKEN_PROGRAM_ID));
  validateWithdrawalInstructions(transaction, { quote, wrappedSolRentLamports: rent }); return { transaction, addresses: keys };
}
export async function main(args = process.argv.slice(2)) {
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    console.log('Servo small devnet liquidity withdrawal\n\nUsage: node pool-withdraw-devnet.mjs withdraw --send-devnet\n       node pool-withdraw-devnet.mjs verify\n\nRedeems exactly 13416406 LP base units, one percent rounded down.\nUnsigned simulation before signing; one recorded submission, never an automatic resend.\nNo extra LP burn/lock, full withdrawal, LP account closure, swaps, deposits, mainnet, or paid funding.'); return;
  }
  assert((args.length === 2 && args[0] === 'withdraw' && args[1] === '--send-devnet') || (args.length === 1 && args[0] === 'verify'), 'Only withdraw --send-devnet, verify, and --help are accepted.');
  return runWithdrawal(args[0]);
}

const accountNames = ['pool', 'payer', 'issuer', 'recipient', 'mint', 'lpMint', 'lp', 'vault0', 'vault1', 'temporary', 'observation'];
const accountAddresses = (keys) => [keys.poolId, keys.owner, keys.issuerServoAccount, keys.recipientServoAccount, keys.servoMint,
  keys.lpMint, keys.issuerLpAccount, keys.vault0, keys.vault1, keys.wrappedSolAccount, keys.observationId];
const readState = (connection, options = {}) => readPoolOperationState(connection, { ...options, validateState: validateWithdrawalState });
const sameState = (actual, expected) => Object.entries(expected).every(([key, value]) => key === 'slot' || key === 'temporaryWrappedSolClosed' || actual[key] === value);
function pacedFetch() {
  let queue = Promise.resolve(), lastRequest = 0;
  return async (...args) => {
    let release; const previous = queue; queue = new Promise((resolve) => { release = resolve; }); await previous;
    try { const wait = 1200 - (Date.now() - lastRequest); if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastRequest = Date.now(); return await fetch(...args); } finally { release(); }
  };
}
async function prepareWithdrawal(connection, before) {
  const quote = quoteWithdrawal(before), rent = await connection.getMinimumBalanceForRentExemption(165, FINALIZED);
  validateWithdrawalBudget({ initialLamports: before.payerLamports, currentLamports: before.payerLamports, peakAdditionalDebitLamports: BigInt(rent) + 5000n });
  const latest = await connection.getLatestBlockhash(FINALIZED), built = await buildUnsignedWithdrawalTransaction({ quote, wrappedSolRentLamports: rent, recentBlockhash: latest.blockhash });
  assert(await connection.getAccountInfo(built.addresses.wrappedSolAccount, FINALIZED) === null, 'The temporary wrapped-SOL address already exists.');
  const message = new TransactionMessage({ payerKey: built.addresses.owner, recentBlockhash: latest.blockhash, instructions: built.transaction.instructions }).compileToV0Message();
  const unsigned = new VersionedTransaction(message), fee = (await connection.getFeeForMessage(message, FINALIZED)).value;
  assert(fee === 5000, 'The single-signature network fee differs from the reviewed 5000 lamports.');
  const response = await connection.simulateTransaction(unsigned, { sigVerify: false, replaceRecentBlockhash: true, commitment: FINALIZED,
    minContextSlot: before.slot, accounts: { encoding: 'base64', addresses: accountAddresses(built.addresses).map(address) } });
  assert(response.value.err === null && response.value.accounts?.length === accountNames.length, 'The unsigned withdrawal simulation failed or omitted required proof accounts.');
  const decoded = response.value.accounts.map((info) => {
    if (info === null) return null;
    assert(Array.isArray(info.data) && info.data[1] === 'base64', 'Unexpected simulation account encoding.');
    return { ...info, owner: new PublicKey(info.owner), data: Buffer.from(info.data[0], 'base64') };
  });
  const expectedAfter = await parsePoolOperationState(Object.fromEntries(accountNames.map((name, index) => [name, decoded[index]])),
    built.addresses, response.context.slot, true, validateWithdrawalState);
  validateWithdrawalTransition(before, expectedAfter, { quote, networkFeeLamports: fee });
  validateWithdrawalBudget({ initialLamports: before.payerLamports, currentLamports: expectedAfter.payerLamports });
  const allowed = new Set([POOL_PROGRAM, SystemProgram.programId.toBase58(), TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58(), MEMO.toBase58()]);
  assert((response.value.logs ?? []).every((line) => { const match = /^Program (\w+) invoke/.exec(line); return !match || allowed.has(match[1]); }), 'Simulation invoked an unreviewed program.');
  const fresh = await readState(connection, { minContextSlot: Math.max(before.slot, response.context.slot) });
  assert(sameState(fresh, before), 'Actual pool or wallet state changed during the unsigned simulation.');
  const height = await connection.getBlockHeight(FINALIZED), valid = await connection.isBlockhashValid(latest.blockhash, { commitment: FINALIZED, minContextSlot: fresh.slot });
  assert(valid.value && latest.lastValidBlockHeight - height >= 20, 'The checked withdrawal blockhash is expired or too near expiry; no key was opened.');
  return { ...built, unsigned, latest, rent, quote, before, expectedAfter, simulationSlot: response.context.slot, simulationUnits: response.value.unitsConsumed ?? null };
}
function validateJournal(journal) {
  assert(journal?.version === 1 && journal.network === 'devnet' && journal.rpcUrl === DEVNET_RPC && journal.genesisHash === DEVNET_GENESIS &&
    journal.owner === PRACTICE_PAYER && journal.poolId === EXPECTED_POOL_ID && journal.lpAmountRaw === WITHDRAW_LP_RAW.toString() &&
    typeof journal.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(journal.signature) && /^[a-f0-9]{64}$/.test(journal.messageHash) &&
    Number.isSafeInteger(journal.lastValidBlockHeight) && journal.networkFeeLamports === '5000' && journal.unsignedSimulationPassed === true,
    'The existing withdrawal record lacks the selected devnet operation, checked message, signature, expiry, or fee proof.');
  validateWithdrawalTransition(journal.before, journal.expectedAfter, { quote: journal.quote, networkFeeLamports: journal.networkFeeLamports });
  validateWithdrawalBudget({ initialLamports: journal.before.payerLamports, currentLamports: journal.expectedAfter.payerLamports });
}
async function verifyWithdrawal(connection, journal) {
  validateJournal(journal); const status = await waitForFinalizedSignature(connection, journal);
  const receipt = await connection.getTransaction(journal.signature, { commitment: FINALIZED, maxSupportedTransactionVersion: 0 });
  assert(receipt?.meta?.err === null && receipt.transaction.signatures[0] === journal.signature, 'The recorded withdrawal finalized receipt is missing or unsuccessful.');
  const message = receipt.transaction.message, keys = message.staticAccountKeys;
  assert(message.header.numRequiredSignatures === 1 && keys?.[0].toBase58() === PRACTICE_PAYER && hash(message.serialize()) === journal.messageHash &&
    String(receipt.meta.preBalances[0]) === journal.before.payerLamports && String(receipt.meta.postBalances[0]) === journal.expectedAfter.payerLamports &&
    String(receipt.meta.fee) === journal.networkFeeLamports, 'The finalized withdrawal message, payer pre/post balance, or network fee differs from the checked simulation.');
  const addresses = derivePoolAddresses();
  const tokenAmount = (records, key) => {
    const index = keys.findIndex((value) => value.equals(key)), found = records?.find((value) => value.accountIndex === index);
    assert(found && /^\d+$/.test(found.uiTokenAmount.amount), 'The finalized receipt omitted an exact withdrawal token balance.'); return integer(found.uiTokenAmount.amount);
  };
  for (const [key, field] of [[addresses.issuerServoAccount, 'issuerTokenBalanceRaw'], [addresses.vault0, 'vault0AmountRaw'],
    [addresses.vault1, 'vault1AmountRaw'], [addresses.issuerLpAccount, 'lpBalanceRaw']]) {
    assert(tokenAmount(receipt.meta.preTokenBalances, key) === integer(journal.before[field]) && tokenAmount(receipt.meta.postTokenBalances, key) === integer(journal.expectedAfter[field]),
      'The actual finalized Servo, vault, or redeemed LP balance differs from the recorded withdrawal.');
  }
  const actual = await readState(connection, { minContextSlot: Math.max(status.slot, receipt.slot), temporary: new PublicKey(journal.temporaryWrappedSolAccount) });
  assert(sameState(actual, journal.expectedAfter) && actual.temporaryWrappedSolClosed, 'Current actual pool, LP supply, fee counters, wallet, or temporary account differs from the finalized withdrawal.');
  validateWithdrawalTransition(journal.before, actual, { quote: journal.quote, networkFeeLamports: journal.networkFeeLamports });
  const budget = validateWithdrawalBudget({ initialLamports: journal.before.payerLamports, currentLamports: actual.payerLamports });
  const checkedAt = new Date().toISOString(), report = { version: 1, recordType: 'finalized-devnet-small-withdrawal', exerciseComplete: true,
    stage: 'one-percent-withdrawal-finalized-and-verified', checkedAt, network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: DEVNET_GENESIS,
    commitment: FINALIZED, poolId: EXPECTED_POOL_ID, transactionSignature: journal.signature, transactionExplorer: txLink(journal.signature),
    financialValue: 'none', redeemedLpRaw: WITHDRAW_LP_RAW.toString(), quote: journal.quote, before: journal.before, after: actual,
    receipt: { slot: receipt.slot, signatureStatus: 'finalized', err: null, messageHash: journal.messageHash, networkFeeLamports: journal.networkFeeLamports,
      payerPreLamports: String(receipt.meta.preBalances[0]), payerPostLamports: String(receipt.meta.postBalances[0]), netDebitLamports: budget.netDebitLamports.toString() },
    protocolRequiredLpRedemptionOnly: true, additionalLpBurnOrLock: false, lpAccountClosed: false, fullWithdrawal: false,
    notice: 'Owner devnet practice only. The protocol redeems the selected one-percent LP amount. All remaining LP units stay with the issuer. No extra burn/lock, swaps, deposits, mainnet, paid funding, or real financial value.' };
  await writePublicJson(REPORT, report); await writePublicJson(JOURNAL, { ...journal, status: 'verified', finalizedSlot: receipt.slot, verifiedAt: checkedAt });
  console.log('The small devnet liquidity withdrawal is finalized and verified.'); console.log('Returned test-SOL lamports:', journal.quote.output0Raw);
  console.log('Returned Servo base units:', journal.quote.output1Raw); console.log('Remaining LP base units:', actual.lpBalanceRaw); console.log('Public report:', REPORT); return report;
}
async function runWithdrawal(command) {
  validateWithdrawalConfig(await readPublicJson(path.join(ROOT, 'pool-withdraw-config.json')));
  const connection = new Connection(DEVNET_RPC, { commitment: FINALIZED, disableRetryOnRateLimit: true, fetch: pacedFetch() });
  return withPracticeLock(async () => {
    const previous = await readPublicJson(JOURNAL, { optional: true });
    if (previous) return verifyWithdrawal(connection, previous); // A tracked attempt is reconciled, never rebuilt or resent.
    assert(command === 'withdraw', 'There is no recorded small withdrawal to verify.');
    const before = await readState(connection), prepared = await prepareWithdrawal(connection, before);
    validateWithdrawalInstructions(prepared.transaction, { quote: prepared.quote, wrappedSolRentLamports: prepared.rent });
    const checked = new TransactionMessage({ payerKey: prepared.transaction.feePayer, recentBlockhash: prepared.latest.blockhash, instructions: prepared.transaction.instructions }).compileToV0Message();
    const unsigned = prepared.unsigned, bytes = Buffer.from(unsigned.message.serialize());
    assert(bytes.equals(Buffer.from(checked.serialize())) && unsigned.signatures.length === 1 && unsigned.signatures[0].every((byte) => byte === 0), 'The signing message differs from the independently checked, unsigned withdrawal.');
    const payer = await loadPracticePayer(); try { unsigned.sign([payer]); } finally { payer.secretKey.fill(0); }
    const signature = unsigned.signatures[0], publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), new PublicKey(PRACTICE_PAYER).toBuffer()]), format: 'der', type: 'spki' });
    const messageHash = validateMessageIntegrity({ beforeBytes: bytes, afterBytes: unsigned.message.serialize(), signatureCount: unsigned.signatures.length,
      payer: unsigned.message.staticAccountKeys[0].toBase58(), signatureValid: verifyEd25519(null, bytes, publicKey, signature) });
    let journal = { version: 1, network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: DEVNET_GENESIS, owner: PRACTICE_PAYER, poolId: EXPECTED_POOL_ID,
      lpAmountRaw: WITHDRAW_LP_RAW.toString(), signature: base58(signature), messageHash, status: 'signed-recorded', blockhash: prepared.latest.blockhash,
      lastValidBlockHeight: prepared.latest.lastValidBlockHeight, temporaryWrappedSolAccount: prepared.addresses.wrappedSolAccount.toBase58(), networkFeeLamports: '5000',
      before, expectedAfter: prepared.expectedAfter, quote: prepared.quote, simulationSlot: prepared.simulationSlot, simulationUnits: prepared.simulationUnits,
      unsignedSimulationPassed: true, recordedAt: new Date().toISOString() };
    validateJournal(journal); await writePublicJson(JOURNAL, journal); // fsyncs the signature and checked message before the only broadcast.
    try {
      const returned = await connection.sendRawTransaction(unsigned.serialize(), { skipPreflight: false, preflightCommitment: FINALIZED, maxRetries: 0 });
      assert(returned === journal.signature, 'The RPC returned a different withdrawal signature.'); journal = { ...journal, status: 'submitted', submittedAt: new Date().toISOString() };
      await writePublicJson(JOURNAL, journal);
    } catch { await writePublicJson(JOURNAL, { ...journal, status: 'uncertain' }); throw new Error('The one withdrawal submission is unresolved. Its signature is recorded. Use verify; no replacement will be built or sent.'); }
    return verifyWithdrawal(connection, journal);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error('Small devnet withdrawal stopped:', error.message); process.exitCode = 1; });
}
