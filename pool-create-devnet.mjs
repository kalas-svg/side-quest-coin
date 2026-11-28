#!/usr/bin/env node
/** Separately authorized, single-attempt creation of the selected devnet pool. */
import fs from 'node:fs/promises';
import { constants as FS } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, createPublicKey, verify as verifyEd25519, randomUUID } from 'node:crypto';
import { Connection, PublicKey, Keypair, SystemProgram, TransactionMessage } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, NATIVE_MINT, unpackMint, unpackAccount,
} from '@solana/spl-token';
import {
  DEVNET_RPC, DEVNET_GENESIS, POOL_PROGRAM, FEE_ACCOUNT, CONFIG_ACCOUNT, SERVO_MINT, PRACTICE_PAYER,
  PRACTICE_RECIPIENT, SERVO_AMOUNT_RAW, WSOL_AMOUNT_RAW,
  derivePoolAddresses, validatePoolConfig, validatePoolInstructions, validateBudget,
  isClosedSimulationAccount, prepareUnsignedPoolSimulation, readPoolPreparationState,
} from './pool-devnet.mjs';
import { base58 } from './devnet.mjs';

export const EXPECTED_POOL_ID = 'CSyvtBVEvL59JQDdThiY9oLjqiMh1KYEMeqHoU6AW8dd';
const COMMITMENT = 'finalized';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PRIVATE_DIRECTORY = path.join(ROOT, '.private');
const KEY_DIRECTORY = path.join(PRIVATE_DIRECTORY, 'devnet');
const KEY_FILE = path.join(KEY_DIRECTORY, 'payer.json');
const LOCK_FILE = path.join(PRIVATE_DIRECTORY, 'devnet.lock');
const JOURNAL_FILE = path.join(ROOT, 'pool-create-session.json');
const REPORT_FILE = path.join(ROOT, 'pool-create-report.json');
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const json = (value) => `${JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2)}\n`;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const txLink = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
const addressLink = (address) => `https://explorer.solana.com/address/${address}?cluster=devnet`;
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function validateCreationConfig(config) {
  const expected = {
    version: 1, status: 'devnet-pool-creation-authorized', operation: 'create-selected-cpmm-pool',
    network: 'devnet', rpcUrl: DEVNET_RPC, expectedGenesisHash: DEVNET_GENESIS,
    owner: PRACTICE_PAYER, expectedPoolId: EXPECTED_POOL_ID,
    authorization: { userInstruction: 'step 3', devnetPoolCreationAuthorized: true,
      realMoneySpendingAuthorized: false, mainnetCreationAuthorized: false, financialCommitmentsAuthorized: false },
  };
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === 'object') {
      for (const [field, required] of Object.entries(value)) assert(config?.[key]?.[field] === required, `Creation authorization changed: ${key}.${field}.`);
    } else assert(config?.[key] === value, `Creation setting changed: ${key}.`);
  }
  return true;
}

/** A recorded attempt never permits an automatic rebuild or second broadcast. */
export function creationDecision({ journal, signatureStatus, poolExists, blockHeight }) {
  if (journal === null || journal === undefined) return poolExists ? 'reject-untracked' : 'prepare';
  if (!journal.signature || signatureStatus?.err) return 'manual-review';
  if (signatureStatus?.confirmationStatus === 'finalized') return 'verify-finalized';
  if (signatureStatus) return 'wait';
  if (Number.isSafeInteger(blockHeight) && Number.isSafeInteger(journal.lastValidBlockHeight) && blockHeight > journal.lastValidBlockHeight) return 'manual-review';
  return 'wait';
}

export function validateSignerFileMetadata({ directories, file }) {
  assert(Array.isArray(directories) && directories.length === 2 && directories.every((entry) =>
    entry.isDirectory === true && entry.symlink === false && Number.isInteger(entry.mode) && (entry.mode & 0o777) === 0o700),
  'Both practice key directories must be real directories with mode 700.');
  assert(file?.regularFile === true && file.symlink === false && Number.isInteger(file.mode) && (file.mode & 0o777) === 0o600,
    'The practice payer key must be a regular, nonsymlink file with mode 600.');
  return true;
}

export function validateMessageIntegrity({ beforeBytes, afterBytes, signatureCount, payer, signatureValid }) {
  assert(beforeBytes instanceof Uint8Array && beforeBytes.length > 0 && afterBytes instanceof Uint8Array &&
    Buffer.from(beforeBytes).equals(Buffer.from(afterBytes)), 'The checked transaction message changed during signing.');
  assert(signatureCount === 1 && payer === PRACTICE_PAYER && signatureValid === true, 'The transaction must have one valid signature from the pinned practice payer.');
  return hash(beforeBytes);
}

function sqrt(value) {
  if (value < 2n) return value;
  let current = value, next = (value + 1n) / 2n;
  while (next < current) { current = next; next = (current + value / current) / 2n; }
  return current;
}

export function validateCreatedPoolState(snapshot, journal) {
  const keys = derivePoolAddresses();
  assert(snapshot.network === 'devnet' && snapshot.genesisHash === DEVNET_GENESIS, 'Pool verification is on the wrong network.');
  assert(snapshot.poolId === EXPECTED_POOL_ID && snapshot.programId === POOL_PROGRAM && snapshot.configId === CONFIG_ACCOUNT &&
    snapshot.creator === PRACTICE_PAYER && snapshot.tradeFeeRate === '2500' && snapshot.createPoolFeeLamports === '150000000',
  'The created pool identity, config, creator, or fees differ from the selected pool.');
  assert(snapshot.creatorFeeEnabled === false && snapshot.status === 0, 'The created pool has unexpected operation or creator-fee flags.');
  assert(snapshot.token0Mint === keys.token0Mint.toBase58() && snapshot.token1Mint === keys.token1Mint.toBase58() &&
    snapshot.token0Program === keys.token0Program.toBase58() && snapshot.token1Program === keys.token1Program.toBase58() &&
    snapshot.observationId === keys.observationId.toBase58(), 'The created pool mints, token programs, or observation account differ.');
  assert(Array.isArray(snapshot.vaults) && snapshot.vaults.length === 2, 'Both created pool vaults must be verified.');
  for (const [index, mint, program, vault] of [[0, keys.token0Mint, keys.token0Program, keys.vault0], [1, keys.token1Mint, keys.token1Program, keys.vault1]]) {
    const observed = snapshot.vaults[index];
    const amount = mint.equals(NATIVE_MINT) ? WSOL_AMOUNT_RAW : SERVO_AMOUNT_RAW;
    assert(observed.address === vault.toBase58() && observed.programId === program.toBase58() && observed.mint === mint.toBase58() &&
      observed.owner === keys.authority.toBase58() && observed.amountRaw === amount.toString() && observed.initialized === true &&
      observed.frozen === false && observed.delegate === null && observed.closeAuthority === null, 'A created vault has unexpected ownership, reserves, or account settings.');
  }
  const liquidity = sqrt(SERVO_AMOUNT_RAW * WSOL_AMOUNT_RAW);
  const lp = snapshot.lp;
  assert(lp?.mint === keys.lpMint.toBase58() && lp.account === keys.issuerLpAccount.toBase58() && lp.owner === PRACTICE_PAYER &&
    lp.mintAuthority === keys.authority.toBase58() && lp.freezeAuthority === null && lp.decimals === 9 &&
    lp.initialized === true && lp.frozen === false && lp.delegate === null && lp.closeAuthority === null &&
    lp.supplyRaw === (liquidity - 100n).toString() && lp.balanceRaw === lp.supplyRaw && lp.accountingSupplyRaw === liquidity.toString(),
  'The issuer must retain the expected LP tokens, accounting for 100 locked base units.');
  assert(snapshot.issuerTokenBalanceRaw === '3563994000000' && snapshot.recipientTokenBalanceRaw === '6000000' &&
    snapshot.tokenSupplyRaw === '3600000000000' && snapshot.temporaryWrappedSolClosed === true,
  'Created-pool balances, unchanged token supply, or wrapped-SOL closure differ from the reviewed result.');
  assert(journal && /^\d+$/.test(journal.initialPayerLamports) && /^\d+$/.test(journal.expectedTotalDebitLamports) &&
    /^\d+$/.test(snapshot.payerLamportsAfter), 'Exact initial and final payer balances are required for creation-cost verification.');
  const totalDebitLamports = BigInt(journal.initialPayerLamports) - BigInt(snapshot.payerLamportsAfter);
  assert(totalDebitLamports === BigInt(journal.expectedTotalDebitLamports), 'Actual creation cost differs from the freshly simulated and authorized transaction.');
  return validateBudget({ initialLamports: journal.initialPayerLamports, totalDebitLamports });
}

export async function main(args = process.argv.slice(2)) {
  if (args.length === 0 || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    console.log(`Servo pool creation — selected Solana devnet pool only

Usage: node pool-create-devnet.mjs create --send-devnet
       node pool-create-devnet.mjs verify

create requires fresh public checks and unsigned simulation before opening the
separate practice payer key. A recorded attempt is reconciled, never rebuilt or
broadcast again automatically. verify reads the existing tracked pool.
No swaps, mainnet, custom wallets, paid funding, or financial commitments.`);
    return;
  }
  if (args[0] === 'create' && args.length === 1) throw new Error('Creation requires the explicit --send-devnet flag.');
  if (!((args.length === 2 && args[0] === 'create' && args[1] === '--send-devnet') || (args.length === 1 && args[0] === 'verify'))) {
    throw new Error('Unknown command or option. Only create --send-devnet, verify, and --help are accepted.');
  }
  return runCreation(args[0]);
}

export async function readPublicJson(filename, { optional = false } = {}) {
  let info;
  try { info = await fs.lstat(filename); }
  catch (error) { if (optional && error.code === 'ENOENT') return null; throw error; }
  assert(info.isFile() && !info.isSymbolicLink(), 'Public configuration and journal files must be regular, nonsymlink files.');
  return JSON.parse(await fs.readFile(filename, 'utf8'));
}

export async function writePublicJson(filename, value) {
  try { const info = await fs.lstat(filename); assert(info.isFile() && !info.isSymbolicLink(), 'The public record destination must be a regular file.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = `${filename}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o644);
  try { await handle.writeFile(json(value)); await handle.sync(); }
  finally { await handle.close(); }
  try {
    await fs.rename(temporary, filename);
    const directory = await fs.open(ROOT, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
}

export async function withPracticeLock(action) {
  const directory = await fs.lstat(PRIVATE_DIRECTORY);
  assert(directory.isDirectory() && !directory.isSymbolicLink() && (directory.mode & 0o777) === 0o700,
    'The existing private practice directory must be a real directory with mode 700.');
  let lock;
  try { lock = await fs.open(LOCK_FILE, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('A practice-wallet operation is already locked. Review it before retrying; locks are never removed automatically.'); throw error; }
  try { await lock.writeFile(json({ operation: 'selected-devnet-pool-creation', pid: process.pid, startedAt: new Date().toISOString() })); await lock.sync(); return await action(); }
  finally { await lock.close(); await fs.unlink(LOCK_FILE); }
}

export async function loadPracticePayer() {
  const directories = await Promise.all([PRIVATE_DIRECTORY, KEY_DIRECTORY].map(async (filename) => {
    const info = await fs.lstat(filename);
    return { isDirectory: info.isDirectory(), symlink: info.isSymbolicLink(), mode: info.mode };
  }));
  const info = await fs.lstat(KEY_FILE);
  validateSignerFileMetadata({ directories, file: { regularFile: info.isFile(), symlink: info.isSymbolicLink(), mode: info.mode } });
  const handle = await fs.open(KEY_FILE, FS.O_RDONLY | FS.O_NOFOLLOW);
  try {
    const opened = await handle.stat();
    assert(opened.isFile() && opened.dev === info.dev && opened.ino === info.ino && (opened.mode & 0o777) === 0o600,
      'The practice payer file changed while it was being opened.');
    let payer;
    try {
      const bytes = JSON.parse(await handle.readFile('utf8'));
      assert(Array.isArray(bytes) && bytes.length === 64 && bytes.every((item) => Number.isInteger(item) && item >= 0 && item <= 255), 'Invalid key.');
      payer = Keypair.fromSecretKey(Uint8Array.from(bytes));
      bytes.fill(0);
    } catch { throw new Error('The local practice payer key is invalid; its contents have not been printed.'); }
    assert(payer.publicKey.toBase58() === PRACTICE_PAYER, 'The local key does not belong to the selected practice payer.');
    return payer;
  } finally { await handle.close(); }
}

function validateJournal(journal) {
  assert(journal?.version === 1 && journal.network === 'devnet' && journal.rpcUrl === DEVNET_RPC &&
    journal.genesisHash === DEVNET_GENESIS && journal.owner === PRACTICE_PAYER && journal.poolId === EXPECTED_POOL_ID &&
    journal.poolProgram === POOL_PROGRAM && journal.ammConfig === CONFIG_ACCOUNT && journal.feeAccount === FEE_ACCOUNT &&
    journal.servoAmountRaw === SERVO_AMOUNT_RAW.toString() && journal.wrappedSolAmountRaw === WSOL_AMOUNT_RAW.toString(),
  'The existing pool attempt journal differs from the selected devnet operation.');
  assert(typeof journal.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(journal.signature) &&
    typeof journal.messageHash === 'string' && /^[a-f0-9]{64}$/.test(journal.messageHash) &&
    typeof journal.blockhash === 'string' && Number.isSafeInteger(journal.lastValidBlockHeight) &&
    /^\d+$/.test(journal.initialPayerLamports) && /^\d+$/.test(journal.expectedTotalDebitLamports) &&
    /^\d+$/.test(journal.expectedNetworkFeeLamports), 'The existing attempt lacks the public signature, message, expiry, or exact cost evidence needed for reconciliation.');
  assert(typeof journal.temporaryWrappedSolAccount === 'string' &&
    !new PublicKey(journal.temporaryWrappedSolAccount).equals(new PublicKey(PRACTICE_PAYER)), 'The attempt lacks its distinct temporary wrapped-SOL address.');
  validateBudget({ initialLamports: journal.initialPayerLamports, totalDebitLamports: journal.expectedTotalDebitLamports });
  return journal;
}

export async function waitForFinalizedSignature(connection, journal) {
  const deadline = Date.now() + 45_000;
  while (true) {
    const [statuses, blockHeight] = await Promise.all([
      connection.getSignatureStatuses([journal.signature], { searchTransactionHistory: true }),
      connection.getBlockHeight(COMMITMENT),
    ]);
    const status = statuses.value[0];
    const decision = creationDecision({ journal, signatureStatus: status, blockHeight, poolExists: false });
    if (decision === 'verify-finalized') return status;
    if (decision === 'manual-review') throw new Error('The recorded creation attempt failed or expired without finalized proof. Stop for manual review; no replacement transaction will be built or sent.');
    if (Date.now() >= deadline) throw new Error('The recorded signature is still unresolved. Rerun verify to reconcile it; this tool will never broadcast it again.');
    await delay(1500);
  }
}

function accountSummary(address, info, program) {
  const account = unpackAccount(address, info, program);
  return { address: address.toBase58(), programId: info.owner.toBase58(), mint: account.mint.toBase58(), owner: account.owner.toBase58(),
    amountRaw: account.amount.toString(), initialized: account.isInitialized, frozen: account.isFrozen,
    delegate: account.delegate?.toBase58() ?? null, closeAuthority: account.closeAuthority?.toBase58() ?? null };
}

async function verifyTrackedPool(connection, journal, finalizedStatus) {
  assert(finalizedStatus?.confirmationStatus === 'finalized' && finalizedStatus.err === null,
    'The recorded pool-creation transaction must be finalized successfully before pool verification.');
  assert(await connection.getGenesisHash() === DEVNET_GENESIS, 'The RPC genesis changed before verification.');
  const receipt = await connection.getTransaction(journal.signature, { commitment: COMMITMENT, maxSupportedTransactionVersion: 0 });
  assert(receipt?.meta && receipt.meta.err === null && receipt.transaction.signatures[0] === journal.signature,
    'The finalized transaction receipt is missing or unsuccessful.');
  const message = receipt.transaction.message;
  const payer = message.staticAccountKeys?.[0] ?? message.accountKeys?.[0];
  assert(message.header.numRequiredSignatures === 1 && payer?.toBase58() === PRACTICE_PAYER &&
    hash(Buffer.from(message.serialize())) === journal.messageHash, 'The finalized receipt does not match the exact checked and signed payer message.');
  const initial = BigInt(receipt.meta.preBalances[0]);
  const final = BigInt(receipt.meta.postBalances[0]);
  assert(initial === BigInt(journal.initialPayerLamports) && initial - final === BigInt(journal.expectedTotalDebitLamports) &&
    BigInt(receipt.meta.fee) === BigInt(journal.expectedNetworkFeeLamports), 'The finalized receipt payer debit or network fee differs from the fresh simulation.');
  validateBudget({ initialLamports: initial, totalDebitLamports: initial - final });
  const minContextSlot = Math.max(receipt.slot, finalizedStatus.slot);
  const preparation = await readPoolPreparationState(connection, { minContextSlot, requirePoolAbsent: false });
  const keys = derivePoolAddresses();
  const temporary = new PublicKey(journal.temporaryWrappedSolAccount);
  const names = ['pool', 'vault0', 'vault1', 'lpMint', 'lpAccount', 'observation', 'temporary', 'payer', 'issuer', 'recipient', 'servoMint'];
  const response = await connection.getMultipleAccountsInfoAndContext([
    keys.poolId, keys.vault0, keys.vault1, keys.lpMint, keys.issuerLpAccount, keys.observationId,
    temporary, keys.owner, keys.issuerServoAccount, keys.recipientServoAccount, keys.servoMint,
  ], { commitment: COMMITMENT, minContextSlot: Math.max(minContextSlot, preparation.slot) });
  const accounts = Object.fromEntries(names.map((name, index) => [name, response.value[index]]));
  const { CpmmPoolInfoLayout } = await import('@raydium-io/raydium-sdk-v2');
  assert(accounts.pool?.owner.equals(new PublicKey(POOL_PROGRAM)) && accounts.pool.executable === false &&
    accounts.pool.data.length === CpmmPoolInfoLayout.span &&
    accounts.pool.data.subarray(0, 8).equals(createHash('sha256').update('account:PoolState').digest().subarray(0, 8)),
  'The actual pool account does not match the pinned CPMM program and layout.');
  const pool = CpmmPoolInfoLayout.decode(accounts.pool.data);
  for (const [field, expected] of [['vaultA', keys.vault0], ['vaultB', keys.vault1], ['mintLp', keys.lpMint]]) {
    assert(pool[field].equals(expected), `The created pool ${field} differs from its deterministic address.`);
  }
  assert(pool.lpDecimals === 9 && pool.mintDecimalA === 9 && pool.mintDecimalB === 6 && pool.feeOn === 0 &&
    ['protocolFeesMintA', 'protocolFeesMintB', 'fundFeesMintA', 'fundFeesMintB', 'creatorFeesMintA', 'creatorFeesMintB'].every((field) => pool[field].isZero()),
  'The created pool decimals, fee mode, or initial fee counters differ.');
  assert(accounts.observation?.owner.equals(new PublicKey(POOL_PROGRAM)) && accounts.observation.executable === false &&
    accounts.observation.data.length === 4075, 'The created observation account is missing or owned by another program.');
  const lpMint = unpackMint(keys.lpMint, accounts.lpMint, TOKEN_PROGRAM_ID);
  assert(lpMint.isInitialized, 'The created LP mint is not initialized.');
  const lpAccount = accountSummary(keys.issuerLpAccount, accounts.lpAccount, TOKEN_PROGRAM_ID);
  assert(lpAccount.mint === keys.lpMint.toBase58(), 'The retained LP account points to another mint.');
  const issuer = accountSummary(keys.issuerServoAccount, accounts.issuer, TOKEN_2022_PROGRAM_ID);
  const recipient = accountSummary(keys.recipientServoAccount, accounts.recipient, TOKEN_2022_PROGRAM_ID);
  for (const [account, owner] of [[issuer, PRACTICE_PAYER], [recipient, PRACTICE_RECIPIENT]]) {
    assert(account.owner === owner && account.mint === SERVO_MINT && account.initialized && !account.frozen &&
      account.delegate === null && account.closeAuthority === null, 'A practice token account has unexpected ownership or restrictions.');
  }
  const mint = unpackMint(keys.servoMint, accounts.servoMint, TOKEN_2022_PROGRAM_ID);
  assert(mint.decimals === 6 && mint.isInitialized && mint.mintAuthority?.equals(keys.owner) && mint.freezeAuthority === null,
    'The original mint authority, freeze setting, or decimals changed.');
  assert(accounts.payer?.owner.equals(SystemProgram.programId) && accounts.payer.executable === false,
    'The actual payer is no longer a normal system account.');
  const snapshot = {
    network: 'devnet', genesisHash: DEVNET_GENESIS, slot: response.context.slot,
    poolId: keys.poolId.toBase58(), programId: accounts.pool.owner.toBase58(), configId: pool.configId.toBase58(),
    creator: pool.poolCreator.toBase58(), tradeFeeRate: preparation.ammConfig.tradeFeeRate.toString(),
    createPoolFeeLamports: preparation.ammConfig.createPoolFeeLamports.toString(), creatorFeeEnabled: pool.enableCreatorFee,
    status: pool.status, token0Mint: pool.mintA.toBase58(), token1Mint: pool.mintB.toBase58(),
    token0Program: pool.mintProgramA.toBase58(), token1Program: pool.mintProgramB.toBase58(), observationId: pool.observationId.toBase58(),
    vaults: [accountSummary(keys.vault0, accounts.vault0, keys.token0Program), accountSummary(keys.vault1, accounts.vault1, keys.token1Program)],
    lp: { mint: keys.lpMint.toBase58(), account: keys.issuerLpAccount.toBase58(), owner: lpAccount.owner,
      mintAuthority: lpMint.mintAuthority?.toBase58() ?? null, freezeAuthority: lpMint.freezeAuthority?.toBase58() ?? null,
      decimals: lpMint.decimals, supplyRaw: lpMint.supply.toString(), balanceRaw: lpAccount.amountRaw,
      accountingSupplyRaw: pool.lpAmount.toString(), initialized: lpAccount.initialized, frozen: lpAccount.frozen,
      delegate: lpAccount.delegate, closeAuthority: lpAccount.closeAuthority },
    issuerTokenBalanceRaw: issuer.amountRaw, recipientTokenBalanceRaw: recipient.amountRaw, tokenSupplyRaw: mint.supply.toString(),
    temporaryWrappedSolClosed: isClosedSimulationAccount(accounts.temporary), payerLamportsAfter: String(accounts.payer.lamports),
  };
  const budget = validateCreatedPoolState(snapshot, journal);
  const report = {
    version: 1, recordType: 'finalized-devnet-pool-creation', stage: 'created-and-verified', checkedAt: new Date().toISOString(),
    network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: DEVNET_GENESIS, commitment: COMMITMENT, financialValue: 'none',
    actualPoolCreated: true, swapsPerformedByThisTool: false, transactionSignature: journal.signature,
    transactionExplorer: txLink(journal.signature), poolExplorer: addressLink(EXPECTED_POOL_ID),
    receipt: { slot: receipt.slot, signatureStatus: 'finalized', err: null, messageHash: journal.messageHash,
      payerPreLamports: initial.toString(), payerPostLamports: final.toString(), networkFeeLamports: String(receipt.meta.fee),
      totalDebitLamports: budget.totalDebitLamports.toString(), remainingLamports: budget.remainingLamports.toString() },
    selectedReserves: { servoAmountRaw: SERVO_AMOUNT_RAW.toString(), servoDisplay: '36000.000000', wrappedSolAmountRaw: WSOL_AMOUNT_RAW.toString(), testSolDisplay: '0.050000000' },
    verifiedState: snapshot, retainedMintAndMetadataSettings: preparation.mint,
    notice: 'Owner devnet practice session only. Test assets have no real financial value. Mint and metadata authorities are retained. No swaps, mainnet actions, paid funding, or future commitments were authorized by this tool.',
  };
  await writePublicJson(REPORT_FILE, report);
  await writePublicJson(JOURNAL_FILE, { ...journal, status: 'verified', finalizedSlot: receipt.slot, verifiedAt: report.checkedAt });
  console.log('The selected devnet pool is finalized and verified.');
  console.log('Pool:', EXPECTED_POOL_ID);
  console.log('Transaction:', txLink(journal.signature));
  console.log('Total test-SOL debit:', report.receipt.totalDebitLamports, 'lamports');
  console.log('Public creation report:', REPORT_FILE);
  return report;
}

async function runCreation(command) {
  validateCreationConfig(await readPublicJson(path.join(ROOT, 'pool-create-config.json')));
  validatePoolConfig(await readPublicJson(path.join(ROOT, 'pool-config.json')));
  const connection = new Connection(DEVNET_RPC, { commitment: COMMITMENT, disableRetryOnRateLimit: true });
  assert(await connection.getGenesisHash() === DEVNET_GENESIS, 'The pinned RPC did not return the full devnet genesis hash.');
  assert(derivePoolAddresses().poolId.toBase58() === EXPECTED_POOL_ID, 'The derived pool differs from the user-selected pool.');
  const action = async () => {
    const previous = await readPublicJson(JOURNAL_FILE, { optional: true });
    if (previous) {
      validateJournal(previous);
      const status = await waitForFinalizedSignature(connection, previous);
      return verifyTrackedPool(connection, previous, status);
    }
    assert(command === 'create', 'There is no recorded pool-creation attempt to verify.');
    const existing = await connection.getAccountInfo(new PublicKey(EXPECTED_POOL_ID), COMMITMENT);
    assert(creationDecision({ journal: null, poolExists: existing !== null }) === 'prepare',
      'The pool already exists without a tracked local creation attempt. Refusing to adopt or duplicate it.');
    const prepared = await prepareUnsignedPoolSimulation();
    assert(prepared.report.stage === 'unsigned-simulation-successful' && prepared.report.simulation.err === null &&
      Object.values(prepared.report.actualStateUnchanged).every(Boolean), 'Fresh unsigned pool simulation did not pass every unchanged-state check.');
    validatePoolInstructions(prepared.legacyTransaction, { wrappedSolRentLamports: prepared.wrappedSolRentLamports });
    const transaction = prepared.transaction;
    const messageBytes = Buffer.from(transaction.message.serialize());
    const checkedMessage = new TransactionMessage({ payerKey: prepared.legacyTransaction.feePayer,
      recentBlockhash: prepared.blockhash, instructions: prepared.legacyTransaction.instructions }).compileToV0Message();
    assert(messageBytes.equals(Buffer.from(checkedMessage.serialize())),
      'The unsigned signing message differs from the independently validated legacy instructions and blockhash.');
    assert(transaction.message.header.numRequiredSignatures === 1 && transaction.message.staticAccountKeys[0].toBase58() === PRACTICE_PAYER &&
      transaction.signatures.length === 1 && transaction.signatures[0].every((byte) => byte === 0), 'The freshly checked transaction must be wholly unsigned with one pinned payer.');
    const [height, valid, freshState, genesis] = await Promise.all([
      connection.getBlockHeight(COMMITMENT), connection.isBlockhashValid(prepared.blockhash, { commitment: COMMITMENT, minContextSlot: prepared.report.after.slot }),
      readPoolPreparationState(connection, { minContextSlot: prepared.report.after.slot }), connection.getGenesisHash(),
    ]);
    assert(genesis === DEVNET_GENESIS && valid.value === true && prepared.lastValidBlockHeight - height >= 20,
      'The checked devnet blockhash is expired or too close to expiry; no key was opened or transaction recorded.');
    assert(freshState.payerLamports === prepared.report.before.payerLamports &&
      freshState.source.amountRaw === '3599994000000' && freshState.recipient.amountRaw === '6000000',
    'The public payer or token balances changed after simulation; no key was opened.');
    const simulated = prepared.report.simulation.validatedResult;
    validateBudget({ initialLamports: freshState.payerLamports, totalDebitLamports: simulated.totalDebitLamports });
    // This is the only key load, after the complete public checks and unsigned simulation.
    const payer = await loadPracticePayer();
    try { transaction.sign([payer]); } finally { payer.secretKey.fill(0); }
    const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), new PublicKey(PRACTICE_PAYER).toBuffer()]), format: 'der', type: 'spki' });
    const signature = transaction.signatures[0];
    const messageHash = validateMessageIntegrity({ beforeBytes: messageBytes, afterBytes: transaction.message.serialize(),
      signatureCount: transaction.signatures.length, payer: transaction.message.staticAccountKeys[0].toBase58(),
      signatureValid: verifyEd25519(null, messageBytes, publicKey, signature) });
    let journal = {
      version: 1, network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: DEVNET_GENESIS, owner: PRACTICE_PAYER,
      poolId: EXPECTED_POOL_ID, poolProgram: POOL_PROGRAM, ammConfig: CONFIG_ACCOUNT, feeAccount: FEE_ACCOUNT,
      servoAmountRaw: SERVO_AMOUNT_RAW.toString(), wrappedSolAmountRaw: WSOL_AMOUNT_RAW.toString(),
      signature: base58(signature), messageHash, blockhash: prepared.blockhash, lastValidBlockHeight: prepared.lastValidBlockHeight,
      initialPayerLamports: freshState.payerLamports, expectedTotalDebitLamports: simulated.totalDebitLamports,
      expectedNetworkFeeLamports: simulated.networkFeeLamports, temporaryWrappedSolAccount: prepared.addresses.wrappedSolAccount.toBase58(),
      status: 'signed-recorded', recordedAt: new Date().toISOString(), simulationSlot: prepared.report.simulation.contextSlot,
    };
    validateJournal(journal);
    // Durable public intent precedes the one permitted broadcast. Signed bytes remain in memory.
    await writePublicJson(JOURNAL_FILE, journal);
    try {
      const returnedSignature = await connection.sendRawTransaction(transaction.serialize(), {
        skipPreflight: false, preflightCommitment: COMMITMENT, maxRetries: 0,
      });
      assert(returnedSignature === journal.signature, 'The RPC returned a different signature from the signed transaction.');
      journal = { ...journal, status: 'submitted', submittedAt: new Date().toISOString() };
      await writePublicJson(JOURNAL_FILE, journal);
    } catch (error) {
      await writePublicJson(JOURNAL_FILE, { ...journal, status: 'uncertain', updatedAt: new Date().toISOString() });
      throw new Error(`The single creation submission is unresolved. Its signature is recorded; use verify, never rebuild or resend. RPC detail: ${error.message}`);
    }
    const status = await waitForFinalizedSignature(connection, journal);
    journal = { ...journal, status: 'finalized', finalizedSlot: status.slot, finalizedAt: new Date().toISOString() };
    await writePublicJson(JOURNAL_FILE, journal);
    return verifyTrackedPool(connection, journal, status);
  };
  return command === 'create' ? withPracticeLock(action) : action();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error('Devnet pool creation stopped:', error.message); process.exitCode = 1; });
}
