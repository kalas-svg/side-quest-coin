#!/usr/bin/env node
/** Two separately checked, single-attempt devnet swaps; no LP operations. */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, createPublicKey, verify as verifyEd25519, randomBytes } from 'node:crypto';
import { Connection, PublicKey, Transaction, TransactionMessage, VersionedTransaction, SystemProgram, SystemInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, NATIVE_MINT, unpackAccount, unpackMint,
  createInitializeAccount3Instruction, createCloseAccountInstruction } from '@solana/spl-token';
import { DEVNET_RPC, DEVNET_GENESIS, POOL_PROGRAM, CONFIG_ACCOUNT, SERVO_MINT, PRACTICE_PAYER, PRACTICE_RECIPIENT,
  derivePoolAddresses, readPoolPreparationState, isClosedSimulationAccount } from './pool-devnet.mjs';
import { EXPECTED_POOL_ID, readPublicJson, writePublicJson, withPracticeLock, loadPracticePayer,
  waitForFinalizedSignature, validateMessageIntegrity } from './pool-create-devnet.mjs';
import { base58 } from './devnet.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const JOURNAL = path.join(ROOT, 'pool-trade-session.json'), REPORT = path.join(ROOT, 'pool-trade-report.json');
const FINALIZED = 'finalized', UNITS = 200_000;
export const BUY_INPUT_LAMPORTS = 100_000n, MAX_TRADE_DEBIT = 10_000_000n, MIN_REMAINING = 200_000_000n;
const assert = (value, message) => { if (!value) throw new Error(message); };
const hash = (value) => createHash('sha256').update(value).digest('hex');
const disc = (value) => createHash('sha256').update(value).digest().subarray(0, 8);
const address = (value) => typeof value === 'string' ? value : value?.toBase58?.();
const txLink = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
function integer(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  throw new Error('Trade amounts and balances must be exact integers.');
}
export function validateTradeConfig(config) {
  const expected = { version: 1, status: 'devnet-buy-sell-authorized', operation: 'tiny-buy-then-sell', network: 'devnet',
    rpcUrl: DEVNET_RPC, expectedGenesisHash: DEVNET_GENESIS, owner: PRACTICE_PAYER, poolId: EXPECTED_POOL_ID,
    buyInputLamports: '100000', slippageBps: 50,
    budget: { maximumTotalDebitLamports: '10000000', minimumRemainingLamports: '200000000' },
    authorization: { userInstruction: 'ok start step 4', devnetTradesAuthorized: true, realMoneySpendingAuthorized: false,
      mainnetCreationAuthorized: false, financialCommitmentsAuthorized: false, liquidityRemovalAuthorized: false, lpLockOrBurnAuthorized: false } };
  const check = (actual, required) => { for (const [key, value] of Object.entries(required)) {
    if (value && typeof value === 'object') check(actual?.[key], value);
    else assert(actual?.[key] === value, `The authorized devnet trade setting changed: ${key}.`);
  } };
  check(config, expected); return true;
}
export function quoteExactInput({ amountIn, inputReserve, outputReserve, tradeFeeRate = '2500', protocolFeeRate = '120000', fundFeeRate = '40000' }) {
  const input = integer(amountIn), reserveIn = integer(inputReserve), reserveOut = integer(outputReserve);
  assert(input > 0n && input <= 100_000_000n && reserveIn > 0n && reserveOut > 0n, 'The tiny trade amount or pricing reserves are invalid.');
  assert(integer(tradeFeeRate) === 2500n && integer(protocolFeeRate) === 120000n && integer(fundFeeRate) === 40000n, 'The selected pool fee rates changed.');
  const tradeFeeRaw = (input * 2500n + 999999n) / 1000000n;
  const outputRaw = (input - tradeFeeRaw) * reserveOut / (reserveIn + input - tradeFeeRaw);
  assert(outputRaw > 0n, 'The tiny trade would produce no output.');
  return { amountInRaw: input.toString(), outputRaw: outputRaw.toString(), minOutRaw: ((outputRaw * 9950n + 9999n) / 10000n).toString(),
    tradeFeeRaw: tradeFeeRaw.toString(), protocolFeeRaw: (tradeFeeRaw * 120000n / 1000000n).toString(),
    fundFeeRaw: (tradeFeeRaw * 40000n / 1000000n).toString(), creatorFeeRaw: '0' };
}
export function validateTradeBudget({ initialLamports, currentLamports, peakAdditionalDebitLamports = 0 }) {
  const initial = integer(initialLamports), current = integer(currentLamports), peak = integer(peakAdditionalDebitLamports);
  const netDebit = initial - current;
  assert(initial >= MIN_REMAINING && current >= MIN_REMAINING && netDebit >= 0n && peak >= 0n &&
    netDebit + peak <= MAX_TRADE_DEBIT && current - peak >= MIN_REMAINING,
  'The two-leg rehearsal must stay within 0.01 test SOL, including temporary rent, and leave at least 0.20 test SOL.');
  return { totalDebitLamports: netDebit, remainingLamports: current, peakTotalDebitLamports: netDebit + peak };
}
export function tradeDecision({ leg, signatureStatus, blockHeight }) {
  if (leg === null || leg === undefined) return 'prepare';
  if (!leg.signature || signatureStatus?.err) return 'manual-review';
  if (signatureStatus?.confirmationStatus === FINALIZED) return 'verify-finalized';
  if (!signatureStatus && Number.isSafeInteger(blockHeight) && blockHeight > leg.lastValidBlockHeight) return 'manual-review';
  return 'wait';
}
function equalInstruction(actual, expected) {
  assert(address(actual.programId) === address(expected.programId) && Buffer.from(actual.data).equals(Buffer.from(expected.data)) &&
    actual.keys.length === expected.keys.length && actual.keys.every((key, index) => key.pubkey.equals(expected.keys[index].pubkey) &&
      key.isSigner === expected.keys[index].isSigner && key.isWritable === expected.keys[index].isWritable),
  'A swap program, quantity, payer, destination, account authority, or instruction was substituted.');
}
function swapAccounts(keys, direction) {
  const buy = direction === 'buy';
  return [[keys.owner, true, false], [keys.authority, false, false], [new PublicKey(CONFIG_ACCOUNT), false, false], [keys.poolId, false, true],
    [buy ? keys.wrappedSolAccount : keys.issuerServoAccount, false, true], [buy ? keys.issuerServoAccount : keys.wrappedSolAccount, false, true],
    [buy ? keys.vault0 : keys.vault1, false, true], [buy ? keys.vault1 : keys.vault0, false, true],
    [buy ? TOKEN_PROGRAM_ID : TOKEN_2022_PROGRAM_ID, false, false], [buy ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, false, false],
    [buy ? NATIVE_MINT : keys.servoMint, false, false], [buy ? keys.servoMint : NATIVE_MINT, false, false], [keys.observationId, false, true]];
}
export function validateTradeInstructions(transaction, { direction, amountInRaw, minOutRaw, wrappedSolRentLamports }) {
  assert(['buy', 'sell'].includes(direction), 'Only buy and sell trade directions are supported.');
  const amount = integer(amountInRaw), minimum = integer(minOutRaw), rent = integer(wrappedSolRentLamports);
  assert(amount > 0n && amount <= 100_000_000n && minimum > 0n && (direction !== 'buy' || amount === BUY_INPUT_LAMPORTS) &&
    rent > 0n && rent <= MAX_TRADE_DEBIT, 'The selected tiny trade or temporary rent changed.');
  assert(address(transaction.feePayer) === PRACTICE_PAYER && transaction.signatures.every((item) => item.signature === null || item.signature.every((byte) => byte === 0)), 'The swap must be unsigned with the pinned practice payer.');
  const ix = transaction.instructions;
  assert(ix.length === 6, 'Exactly the six reviewed swap instructions are permitted.');
  equalInstruction(ix[0], ComputeBudgetProgram.setComputeUnitLimit({ units: UNITS }));
  equalInstruction(ix[1], ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n }));
  let create; try { create = SystemInstruction.decodeCreateWithSeed(ix[2]); } catch { throw new Error('Only the reviewed temporary wrapped-SOL creation is permitted.'); }
  const keys = derivePoolAddresses(create.seed);
  equalInstruction(ix[2], SystemProgram.createAccountWithSeed({ fromPubkey: keys.owner, basePubkey: keys.owner, seed: create.seed,
    newAccountPubkey: keys.wrappedSolAccount, lamports: Number(rent + (direction === 'buy' ? amount : 0n)), space: 165, programId: TOKEN_PROGRAM_ID }));
  equalInstruction(ix[3], createInitializeAccount3Instruction(keys.wrappedSolAccount, NATIVE_MINT, keys.owner, TOKEN_PROGRAM_ID));
  const data = Buffer.alloc(24); disc('global:swap_base_input').copy(data); data.writeBigUInt64LE(amount, 8); data.writeBigUInt64LE(minimum, 16);
  equalInstruction(ix[4], { programId: new PublicKey(POOL_PROGRAM), data,
    keys: swapAccounts(keys, direction).map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })) });
  equalInstruction(ix[5], createCloseAccountInstruction(keys.wrappedSolAccount, keys.owner, keys.owner, [], TOKEN_PROGRAM_ID));
  const message = transaction.compileMessage();
  assert(message.header.numRequiredSignatures === 1 && message.accountKeys[0].toBase58() === PRACTICE_PAYER, 'The swap may require only the pinned payer signature.');
  return { direction, amountInRaw: amount.toString(), minOutRaw: minimum.toString(), temporaryWrappedSolAccount: keys.wrappedSolAccount.toBase58() };
}
export async function buildUnsignedTradeTransaction({ direction, amountInRaw, minOutRaw, wrappedSolRentLamports, recentBlockhash, seed = randomBytes(16).toString('hex') }) {
  const keys = derivePoolAddresses(seed), rent = integer(wrappedSolRentLamports), amount = integer(amountInRaw);
  const { makeSwapCpmmBaseInInstruction } = await import('@raydium-io/raydium-sdk-v2');
  const { default: BN } = await import('bn.js');
  const accounts = swapAccounts(keys, direction).map(([key]) => key);
  const swap = makeSwapCpmmBaseInInstruction(new PublicKey(POOL_PROGRAM), ...accounts, new BN(amount.toString()), new BN(minOutRaw.toString()));
  const transaction = new Transaction({ feePayer: keys.owner, recentBlockhash }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: UNITS }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n }),
    SystemProgram.createAccountWithSeed({ fromPubkey: keys.owner, basePubkey: keys.owner, seed, newAccountPubkey: keys.wrappedSolAccount,
      lamports: Number(rent + (direction === 'buy' ? amount : 0n)), space: 165, programId: TOKEN_PROGRAM_ID }),
    createInitializeAccount3Instruction(keys.wrappedSolAccount, NATIVE_MINT, keys.owner, TOKEN_PROGRAM_ID), swap,
    createCloseAccountInstruction(keys.wrappedSolAccount, keys.owner, keys.owner, [], TOKEN_PROGRAM_ID));
  validateTradeInstructions(transaction, { direction, amountInRaw, minOutRaw, wrappedSolRentLamports });
  return { transaction, addresses: keys };
}
export function validateTradeState(state) {
  assert(state.network === 'devnet' && state.genesisHash === DEVNET_GENESIS && state.poolId === EXPECTED_POOL_ID &&
    state.creatorFeeEnabled === false && state.tokenSupplyRaw === '3600000000000' && state.recipientTokenBalanceRaw === '6000000' &&
    state.lpSupplyRaw === '1341640686' && state.lpBalanceRaw === '1341640686' && state.lpAccountingSupplyRaw === '1341640786' &&
    state.creatorFees0Raw === '0' && state.creatorFees1Raw === '0', 'The existing pool, unchanged LP ownership, token supply, recipient, or creator-fee state changed.');
  assert(integer(state.issuerTokenBalanceRaw) + integer(state.recipientTokenBalanceRaw) + integer(state.vault1AmountRaw) === 3600000000000n,
    'Servo token balances do not conserve the selected supply.');
  return true;
}
export function validateTradeTransition(before, after, { direction, amountInRaw, quote, networkFeeLamports }) {
  validateTradeState(before); validateTradeState(after);
  const amount = integer(amountInRaw), output = integer(quote.outputRaw), fee = integer(networkFeeLamports), buy = direction === 'buy';
  assert(fee === 5000n, 'Each tiny swap must use the reviewed 5000-lamport network fee.');
  assert(['buy', 'sell'].includes(direction) && (buy ? amount === BUY_INPUT_LAMPORTS : amount > 0n && amount <= 100000000n), 'Unexpected tiny swap input.');
  const independent = quoteForState(before, direction, amount);
  assert(Object.entries(independent).every(([key, value]) => quote[key] === value), 'The swap quote or minimum output differs from the independent exact-input calculation.');
  const expected = {
    payerLamports: integer(before.payerLamports) + (buy ? -amount : output) - fee,
    issuerTokenBalanceRaw: integer(before.issuerTokenBalanceRaw) + (buy ? output : -amount),
    vault0AmountRaw: integer(before.vault0AmountRaw) + (buy ? amount : -output),
    vault1AmountRaw: integer(before.vault1AmountRaw) + (buy ? -output : amount),
  };
  for (const [key, value] of Object.entries(expected)) assert(integer(after[key]) === value, `The ${direction} ${key} does not match its fresh quote and exact input.`);
  for (const side of [0, 1]) for (const [counter, quoteField] of [['protocolFees', 'protocolFeeRaw'], ['fundFees', 'fundFeeRaw']]) {
    const key = `${counter}${side}Raw`, added = side === (buy ? 0 : 1) ? integer(quote[quoteField]) : 0n;
    assert(integer(after[key]) === integer(before[key]) + added, 'Swap fee counters differ from the independently calculated fees.');
  }
  assert(after.temporaryWrappedSolClosed === true, 'The temporary wrapped-SOL account was not closed and refunded.');
  return { actualOutputRaw: output.toString(), payerDeltaLamports: (integer(after.payerLamports) - integer(before.payerLamports)).toString() };
}

export async function main(args = process.argv.slice(2)) {
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    console.log('Servo devnet buy/sell rehearsal\n\nUsage: node pool-trade-devnet.mjs trade --send-devnet\n       node pool-trade-devnet.mjs verify\n\nBuys with exactly 0.0001 test SOL, then sells exactly the finalized received Servo.\nEach leg is simulated before signing; recorded attempts are never sent again.\nMaximum 0.5% slippage per leg, 0.01 test-SOL budget, 0.20 remaining.\nNo LP changes, mainnet, paid funding, or additional options.'); return;
  }
  assert((args.length === 2 && args[0] === 'trade' && args[1] === '--send-devnet') || (args.length === 1 && args[0] === 'verify'),
    'Only trade --send-devnet, verify, and --help are accepted; trades require the explicit devnet flag.');
  return runTrade(args[0]);
}

function quoteForState(state, direction, amount) {
  const net = (side) => integer(state[`vault${side}AmountRaw`]) - integer(state[`protocolFees${side}Raw`]) - integer(state[`fundFees${side}Raw`]);
  return quoteExactInput({ amountIn: amount, inputReserve: net(direction === 'buy' ? 0 : 1), outputReserve: net(direction === 'buy' ? 1 : 0) });
}
const names = ['pool', 'payer', 'issuer', 'recipient', 'mint', 'lpMint', 'lp', 'vault0', 'vault1', 'temporary', 'observation'];
function stateAddresses(keys, temporary) { return [keys.poolId, keys.owner, keys.issuerServoAccount, keys.recipientServoAccount, keys.servoMint,
  keys.lpMint, keys.issuerLpAccount, keys.vault0, keys.vault1, temporary ?? SystemProgram.programId, keys.observationId]; }
export async function parsePoolOperationState(accounts, keys, slot, checkTemporary, validateState = validateTradeState) {
  const { CpmmPoolInfoLayout } = await import('@raydium-io/raydium-sdk-v2');
  assert(accounts.pool?.owner.toBase58() === POOL_PROGRAM && !accounts.pool.executable && accounts.pool.data.length === CpmmPoolInfoLayout.span &&
    accounts.pool.data.subarray(0, 8).equals(disc('account:PoolState')), 'The existing pool program or layout differs.');
  const pool = CpmmPoolInfoLayout.decode(accounts.pool.data);
  for (const [field, key] of [['configId', new PublicKey(CONFIG_ACCOUNT)], ['poolCreator', keys.owner], ['vaultA', keys.vault0], ['vaultB', keys.vault1],
    ['mintLp', keys.lpMint], ['mintA', NATIVE_MINT], ['mintB', keys.servoMint], ['mintProgramA', TOKEN_PROGRAM_ID], ['mintProgramB', TOKEN_2022_PROGRAM_ID], ['observationId', keys.observationId]]) {
    assert(pool[field].equals(key), `The existing pool ${field} differs from the selected account.`);
  }
  assert(pool.status === 0 && pool.feeOn === 0 && !pool.enableCreatorFee && pool.lpDecimals === 9 && pool.mintDecimalA === 9 && pool.mintDecimalB === 6,
    'The existing pool operation, fee, or decimal settings changed.');
  const token = (key, info, program, mint, owner) => {
    const value = unpackAccount(key, info, program);
    assert(value.mint.equals(mint) && value.owner.equals(owner) && value.isInitialized && !value.isFrozen && value.delegate === null && value.closeAuthority === null,
      'A pool, issuer, recipient, or LP token account has changed ownership or restrictions.'); return value;
  };
  const issuer = token(keys.issuerServoAccount, accounts.issuer, TOKEN_2022_PROGRAM_ID, keys.servoMint, keys.owner);
  const recipient = token(keys.recipientServoAccount, accounts.recipient, TOKEN_2022_PROGRAM_ID, keys.servoMint, new PublicKey(PRACTICE_RECIPIENT));
  const vault0 = token(keys.vault0, accounts.vault0, TOKEN_PROGRAM_ID, NATIVE_MINT, keys.authority);
  const vault1 = token(keys.vault1, accounts.vault1, TOKEN_2022_PROGRAM_ID, keys.servoMint, keys.authority);
  const lp = token(keys.issuerLpAccount, accounts.lp, TOKEN_PROGRAM_ID, keys.lpMint, keys.owner);
  const mint = unpackMint(keys.servoMint, accounts.mint, TOKEN_2022_PROGRAM_ID), lpMint = unpackMint(keys.lpMint, accounts.lpMint, TOKEN_PROGRAM_ID);
  assert(mint.isInitialized && mint.decimals === 6 && mint.mintAuthority?.equals(keys.owner) && mint.freezeAuthority === null &&
    lpMint.isInitialized && lpMint.decimals === 9 && lpMint.mintAuthority?.equals(keys.authority) && lpMint.freezeAuthority === null,
    'The original mint or LP mint settings changed.');
  assert(accounts.payer?.owner.equals(SystemProgram.programId) && accounts.payer.executable === false &&
    accounts.observation?.owner.toBase58() === POOL_PROGRAM && accounts.observation.data.length === 4075 && !accounts.observation.executable,
    'The payer or observation account has an unexpected owner or state.');
  const state = { network: 'devnet', genesisHash: DEVNET_GENESIS, poolId: EXPECTED_POOL_ID, slot,
    payerLamports: String(accounts.payer.lamports), issuerTokenBalanceRaw: issuer.amount.toString(), recipientTokenBalanceRaw: recipient.amount.toString(),
    tokenSupplyRaw: mint.supply.toString(), vault0AmountRaw: vault0.amount.toString(), vault1AmountRaw: vault1.amount.toString(),
    protocolFees0Raw: pool.protocolFeesMintA.toString(), protocolFees1Raw: pool.protocolFeesMintB.toString(),
    fundFees0Raw: pool.fundFeesMintA.toString(), fundFees1Raw: pool.fundFeesMintB.toString(),
    creatorFees0Raw: pool.creatorFeesMintA.toString(), creatorFees1Raw: pool.creatorFeesMintB.toString(), creatorFeeEnabled: pool.enableCreatorFee,
    lpSupplyRaw: lpMint.supply.toString(), lpBalanceRaw: lp.amount.toString(), lpAccountingSupplyRaw: pool.lpAmount.toString(),
    temporaryWrappedSolClosed: !checkTemporary || isClosedSimulationAccount(accounts.temporary) };
  validateState(state); return state;
}
export async function readPoolOperationState(connection, { minContextSlot, temporary, validateState = validateTradeState } = {}) {
  assert(connection.rpcEndpoint === DEVNET_RPC && await connection.getGenesisHash() === DEVNET_GENESIS, 'Only the full pinned devnet genesis and RPC are accepted.');
  const checked = await readPoolPreparationState(connection, { minContextSlot, requirePoolAbsent: false });
  assert(checked.proposedPoolExists && checked.ammConfig.tradeFeeRate === 2500n && checked.ammConfig.protocolFeeRate === 120000n && checked.ammConfig.fundFeeRate === 40000n,
    'The existing pool or selected fee rates changed.');
  const keys = derivePoolAddresses(), result = await connection.getMultipleAccountsInfoAndContext(stateAddresses(keys, temporary),
    { commitment: FINALIZED, minContextSlot: Math.max(minContextSlot ?? 0, checked.slot) });
  return parsePoolOperationState(Object.fromEntries(names.map((name, index) => [name, result.value[index]])), keys, result.context.slot, Boolean(temporary), validateState);
}
const readState = readPoolOperationState;
function sameState(actual, expected) {
  return Object.entries(expected).every(([key, value]) => key === 'slot' || key === 'temporaryWrappedSolClosed' || actual[key] === value);
}
async function prepareLeg(connection, before, initial, direction, amount) {
  const quote = quoteForState(before, direction, amount);
  assert(direction !== 'buy' || integer(quote.outputRaw) <= 100000000n, 'The buy would exceed the reviewed sell-input limit.');
  const [rent, latest] = await Promise.all([connection.getMinimumBalanceForRentExemption(165, FINALIZED), connection.getLatestBlockhash(FINALIZED)]);
  const built = await buildUnsignedTradeTransaction({ direction, amountInRaw: amount, minOutRaw: quote.minOutRaw, wrappedSolRentLamports: rent, recentBlockhash: latest.blockhash });
  assert(await connection.getAccountInfo(built.addresses.wrappedSolAccount, FINALIZED) === null, 'The temporary wrapped-SOL address already exists.');
  const message = new TransactionMessage({ payerKey: built.addresses.owner, recentBlockhash: latest.blockhash, instructions: built.transaction.instructions }).compileToV0Message();
  const transaction = new VersionedTransaction(message), fee = (await connection.getFeeForMessage(message, FINALIZED)).value;
  assert(Number.isSafeInteger(fee) && fee === 5000, 'The single-signature network fee differs from the reviewed 5000 lamports.');
  validateTradeBudget({ initialLamports: initial.payerLamports, currentLamports: before.payerLamports,
    peakAdditionalDebitLamports: BigInt(rent) + BigInt(fee) + (direction === 'buy' ? amount : 0n) });
  const result = await connection.simulateTransaction(transaction, { sigVerify: false, replaceRecentBlockhash: true, commitment: FINALIZED,
    minContextSlot: before.slot, accounts: { encoding: 'base64', addresses: stateAddresses(built.addresses, built.addresses.wrappedSolAccount).map(address) } });
  assert(result.value.err === null && result.value.accounts?.length === names.length, `The unsigned ${direction} simulation failed or omitted proof accounts.`);
  const decoded = result.value.accounts.map((info) => {
    if (info === null) return null;
    assert(Array.isArray(info.data) && info.data[1] === 'base64', 'Unexpected simulation account encoding.');
    return { ...info, owner: new PublicKey(info.owner), data: Buffer.from(info.data[0], 'base64') };
  });
  const expectedAfter = await parsePoolOperationState(Object.fromEntries(names.map((name, index) => [name, decoded[index]])), built.addresses, result.context.slot, true);
  validateTradeTransition(before, expectedAfter, { direction, amountInRaw: amount, quote, networkFeeLamports: fee });
  validateTradeBudget({ initialLamports: initial.payerLamports, currentLamports: expectedAfter.payerLamports });
  const allowed = new Set([POOL_PROGRAM, SystemProgram.programId.toBase58(), TOKEN_PROGRAM_ID.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58()]);
  assert((result.value.logs ?? []).every((line) => { const match = /^Program (\w+) invoke/.exec(line); return !match || allowed.has(match[1]); }), 'Simulation invoked an unreviewed program.');
  const fresh = await readState(connection, { minContextSlot: Math.max(before.slot, result.context.slot) });
  assert(sameState(fresh, before), 'Actual pool or wallet state changed during unsigned simulation.');
  const [height, valid] = await Promise.all([connection.getBlockHeight(FINALIZED), connection.isBlockhashValid(latest.blockhash, { commitment: FINALIZED, minContextSlot: fresh.slot })]);
  assert(valid.value && latest.lastValidBlockHeight - height >= 20, 'The checked swap blockhash is expired or too near expiry; no key was opened.');
  return { ...built, versioned: transaction, before, expectedAfter, quote, fee, rent, latest, simulationSlot: result.context.slot,
    simulationUnits: result.value.unitsConsumed ?? null };
}

function validateJournal(journal) {
  assert(journal?.version === 1 && journal.network === 'devnet' && journal.rpcUrl === DEVNET_RPC && journal.genesisHash === DEVNET_GENESIS &&
    journal.owner === PRACTICE_PAYER && journal.poolId === EXPECTED_POOL_ID && journal.legs && !Object.keys(journal.legs).some((key) => !['buy', 'sell'].includes(key)),
    'The recorded rehearsal differs from the selected devnet pool or owner.');
  validateTradeState(journal.initialState);
  assert(journal.initialState.issuerTokenBalanceRaw === '3563994000000' && journal.initialState.vault0AmountRaw === '50000000' &&
    journal.initialState.vault1AmountRaw === '36000000000' && ['protocolFees0Raw', 'protocolFees1Raw', 'fundFees0Raw', 'fundFees1Raw'].every((key) => journal.initialState[key] === '0'),
    'The rehearsal must start from the finalized original pool reserves and zero accrued fees.');
  for (const direction of ['buy', 'sell']) {
    const leg = journal.legs[direction]; if (!leg) continue;
    assert(leg.direction === direction && typeof leg.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(leg.signature) &&
      /^[a-f0-9]{64}$/.test(leg.messageHash) && Number.isSafeInteger(leg.lastValidBlockHeight) && leg.networkFeeLamports === '5000',
      'A recorded swap lacks its signature, checked message, expiry, or exact network fee.');
    assert(direction !== 'sell' || (journal.legs.buy?.actualOutputRaw && leg.amountInRaw === journal.legs.buy.actualOutputRaw), 'The sell must use exactly the finalized buy output.');
    validateTradeTransition(leg.before, leg.expectedAfter, { direction, amountInRaw: leg.amountInRaw, quote: leg.quote, networkFeeLamports: leg.networkFeeLamports });
    assert(sameState(leg.before, direction === 'buy' ? journal.initialState : journal.legs.buy.expectedAfter), 'A recorded swap baseline differs from the preceding finalized state.');
    validateTradeBudget({ initialLamports: journal.initialState.payerLamports, currentLamports: leg.expectedAfter.payerLamports });
  }
}
async function reconcileLeg(connection, leg) {
  const status = await waitForFinalizedSignature(connection, leg);
  const receipt = await connection.getTransaction(leg.signature, { commitment: FINALIZED, maxSupportedTransactionVersion: 0 });
  assert(receipt?.meta?.err === null && receipt.transaction.signatures[0] === leg.signature, 'The recorded swap finalized receipt is missing or unsuccessful.');
  const message = receipt.transaction.message, keys = message.staticAccountKeys;
  assert(message.header.numRequiredSignatures === 1 && keys?.[0].toBase58() === PRACTICE_PAYER && hash(message.serialize()) === leg.messageHash &&
    String(receipt.meta.preBalances[0]) === leg.before.payerLamports && String(receipt.meta.postBalances[0]) === leg.expectedAfter.payerLamports &&
    String(receipt.meta.fee) === leg.networkFeeLamports, 'The actual finalized swap message, payer pre/post balance, or network fee differs from the recorded simulation.');
  const addresses = derivePoolAddresses();
  const tokenAmount = (records, key) => {
    const index = keys.findIndex((value) => value.equals(key));
    const found = records?.find((value) => value.accountIndex === index);
    assert(found && /^\d+$/.test(found.uiTokenAmount.amount), 'The finalized swap receipt omitted an exact token balance.');
    return integer(found.uiTokenAmount.amount);
  };
  for (const [key, field] of [[addresses.issuerServoAccount, 'issuerTokenBalanceRaw'], [addresses.vault0, 'vault0AmountRaw'], [addresses.vault1, 'vault1AmountRaw']]) {
    assert(tokenAmount(receipt.meta.preTokenBalances, key) === integer(leg.before[field]) && tokenAmount(receipt.meta.postTokenBalances, key) === integer(leg.expectedAfter[field]),
      'The actual finalized token balance change differs from the exact simulated trade.');
  }
  const actualOutput = leg.direction === 'buy' ? tokenAmount(receipt.meta.postTokenBalances, addresses.issuerServoAccount) - tokenAmount(receipt.meta.preTokenBalances, addresses.issuerServoAccount)
    : integer(receipt.meta.postBalances[0]) - integer(receipt.meta.preBalances[0]) + integer(receipt.meta.fee);
  assert(actualOutput === integer(leg.quote.outputRaw) && actualOutput >= integer(leg.quote.minOutRaw), 'The finalized swap output differs from the checked quote or strict slippage minimum.');
  const temporary = await connection.getAccountInfo(new PublicKey(leg.temporaryWrappedSolAccount), { commitment: FINALIZED, minContextSlot: Math.max(status.slot, receipt.slot) });
  assert(isClosedSimulationAccount(temporary), 'The finalized swap temporary wrapped-SOL account is not closed.');
  return { ...leg, status: 'verified', actualOutputRaw: actualOutput.toString(), finalizedSlot: receipt.slot,
    verifiedAt: new Date().toISOString(), transactionExplorer: txLink(leg.signature) };
}
async function sendLeg(connection, journal, prepared, direction, amount) {
  validateTradeInstructions(prepared.transaction, { direction, amountInRaw: amount, minOutRaw: prepared.quote.minOutRaw, wrappedSolRentLamports: prepared.rent });
  const unsigned = prepared.versioned, checked = new TransactionMessage({ payerKey: prepared.transaction.feePayer,
    recentBlockhash: prepared.latest.blockhash, instructions: prepared.transaction.instructions }).compileToV0Message();
  const bytes = Buffer.from(unsigned.message.serialize());
  assert(bytes.equals(Buffer.from(checked.serialize())) && unsigned.signatures.length === 1 && unsigned.signatures[0].every((byte) => byte === 0),
    'The signing message must exactly match the independently checked, wholly unsigned swap.');
  const payer = await loadPracticePayer();
  try { unsigned.sign([payer]); } finally { payer.secretKey.fill(0); }
  const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), new PublicKey(PRACTICE_PAYER).toBuffer()]), format: 'der', type: 'spki' });
  const signature = unsigned.signatures[0];
  const messageHash = validateMessageIntegrity({ beforeBytes: bytes, afterBytes: unsigned.message.serialize(), signatureCount: unsigned.signatures.length,
    payer: unsigned.message.staticAccountKeys[0].toBase58(), signatureValid: verifyEd25519(null, bytes, publicKey, signature) });
  const leg = { direction, status: 'signed-recorded', signature: base58(signature), messageHash, amountInRaw: amount.toString(), quote: prepared.quote,
    blockhash: prepared.latest.blockhash, lastValidBlockHeight: prepared.latest.lastValidBlockHeight, temporaryWrappedSolAccount: prepared.addresses.wrappedSolAccount.toBase58(),
    networkFeeLamports: String(prepared.fee), before: prepared.before, expectedAfter: prepared.expectedAfter, simulationSlot: prepared.simulationSlot,
    simulationUnits: prepared.simulationUnits, unsignedSimulationPassed: true, recordedAt: new Date().toISOString() };
  journal.legs[direction] = leg; validateJournal(journal);
  await writePublicJson(JOURNAL, journal); // Durable signature/message evidence before the single broadcast.
  try {
    const returned = await connection.sendRawTransaction(unsigned.serialize(), { skipPreflight: false, preflightCommitment: FINALIZED, maxRetries: 0 });
    assert(returned === leg.signature, 'The RPC returned a different swap signature.');
    leg.status = 'submitted'; leg.submittedAt = new Date().toISOString(); await writePublicJson(JOURNAL, journal);
  } catch {
    leg.status = 'uncertain'; await writePublicJson(JOURNAL, journal);
    throw new Error('The one swap submission is unresolved. Its signature is recorded. Use verify; the tool will never rebuild or resend this leg.');
  }
  journal.legs[direction] = await reconcileLeg(connection, leg); await writePublicJson(JOURNAL, journal);
}
async function runTrade(command) {
  validateTradeConfig(await readPublicJson(path.join(ROOT, 'pool-trade-config.json')));
  const connection = new Connection(DEVNET_RPC, { commitment: FINALIZED, disableRetryOnRateLimit: true });
  assert(await connection.getGenesisHash() === DEVNET_GENESIS, 'The pinned RPC did not return the full devnet genesis hash.');
  const action = async () => {
    let journal = await readPublicJson(JOURNAL, { optional: true });
    if (!journal) {
      assert(command === 'trade', 'There is no recorded buy/sell rehearsal to verify.');
      const initialState = await readState(connection); validateTradeBudget({ initialLamports: initialState.payerLamports, currentLamports: initialState.payerLamports });
      journal = { version: 1, network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: DEVNET_GENESIS, owner: PRACTICE_PAYER, poolId: EXPECTED_POOL_ID,
        initialState, legs: {}, startedAt: new Date().toISOString() };
    }
    validateJournal(journal);
    for (const direction of ['buy', 'sell']) {
      if (journal.legs[direction]) { journal.legs[direction] = await reconcileLeg(connection, journal.legs[direction]); await writePublicJson(JOURNAL, journal); continue; }
      if (command === 'verify') break;
      const prior = direction === 'buy' ? journal.initialState : journal.legs.buy.expectedAfter;
      const before = await readState(connection, { minContextSlot: direction === 'sell' ? journal.legs.buy.finalizedSlot : prior.slot });
      assert(sameState(before, prior), 'The actual pool or wallet differs from the preceding verified baseline; no additional trade will be signed.');
      const amount = direction === 'buy' ? BUY_INPUT_LAMPORTS : integer(journal.legs.buy.actualOutputRaw);
      const prepared = await prepareLeg(connection, before, journal.initialState, direction, amount);
      await sendLeg(connection, journal, prepared, direction, amount);
    }
    const last = journal.legs.sell ?? journal.legs.buy;
    assert(last?.status === 'verified', 'No swap has finalized successfully yet.');
    const actual = await readState(connection, { minContextSlot: last.finalizedSlot, temporary: new PublicKey(last.temporaryWrappedSolAccount) });
    assert(sameState(actual, last.expectedAfter) && actual.temporaryWrappedSolClosed, 'The final actual pool or wallet state differs from its finalized trade proof.');
    const budget = validateTradeBudget({ initialLamports: journal.initialState.payerLamports, currentLamports: actual.payerLamports });
    const complete = Boolean(journal.legs.sell);
    if (complete) assert(actual.issuerTokenBalanceRaw === journal.initialState.issuerTokenBalanceRaw && journal.legs.sell.amountInRaw === journal.legs.buy.actualOutputRaw,
      'The sell did not return the issuer Servo balance to its starting amount.');
    const report = { version: 1, recordType: 'finalized-devnet-buy-sell', checkedAt: new Date().toISOString(), network: 'devnet', rpcUrl: DEVNET_RPC,
      genesisHash: DEVNET_GENESIS, commitment: FINALIZED, poolId: EXPECTED_POOL_ID, financialValue: 'none', exerciseComplete: complete,
      stage: complete ? 'buy-and-sell-finalized-and-verified' : 'buy-finalized-sell-not-submitted', buy: journal.legs.buy, sell: journal.legs.sell ?? null,
      initialState: journal.initialState, finalState: actual, totalDebitLamports: budget.totalDebitLamports.toString(), remainingLamports: budget.remainingLamports.toString(),
      liquidityRemoved: false, lpLockedOrBurned: false, notice: 'Owner devnet practice only. No real financial value, mainnet activity, paid funding, LP withdrawal, locking, or burning.' };
    await writePublicJson(REPORT, report);
    console.log(complete ? 'The tiny devnet buy and sell are finalized and verified.' : 'The recorded buy is finalized; no sell was submitted by verify.');
    console.log('Bought Servo base units:', journal.legs.buy.actualOutputRaw); console.log('Total test-SOL debit:', report.totalDebitLamports, 'lamports');
    console.log('Public trade report:', REPORT); return report;
  };
  // Verification also updates the public journal; serialize it with submission.
  return withPracticeLock(action);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error('Devnet trade rehearsal stopped:', error.message); process.exitCode = 1; });
}
