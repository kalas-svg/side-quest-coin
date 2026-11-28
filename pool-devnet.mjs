#!/usr/bin/env node
/** Public-key-only preparation and unsigned simulation. No pool is broadcast. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  PublicKey, Connection, Transaction, TransactionMessage, VersionedTransaction,
  SystemProgram, SystemInstruction, ComputeBudgetProgram, SYSVAR_RENT_PUBKEY,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT, getAssociatedTokenAddressSync, unpackMint, unpackAccount,
  getExtensionTypes, getExtensionData, getMetadataPointerState, ExtensionType,
  createInitializeAccount3Instruction, createCloseAccountInstruction,
} from '@solana/spl-token';
import { unpack as unpackMetadata } from '@solana/spl-token-metadata';

export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const POOL_PROGRAM = 'DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb';
export const FEE_ACCOUNT = '3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy';
export const CONFIG_ACCOUNT = '5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy';
export const SERVO_MINT = 'EWGHg5JoxernTPC1KkACMhwd1FbkgZAuYddpCoaxm1aJ';
export const PRACTICE_PAYER = '7BskwAmrZY57pMbaAkeLYfpd3o63TCEETMgtq1b84RLY';
export const PRACTICE_RECIPIENT = '9o7xP6tgeBoT3xi4WeUDZCDfRQtMXoVZQmfUVTjopMTf';
export const SERVO_AMOUNT_RAW = 36_000_000_000n;
export const WSOL_AMOUNT_RAW = 50_000_000n;
export const MAX_TEST_SOL_BUDGET = 300_000_000n;
export const MINIMUM_REMAINING_LAMPORTS = 100_000_000n;
const CREATION_FEE = 150_000_000n;
const EXPECTED_SUPPLY = 3_600_000_000_000n;
const COMMITMENT = 'finalized';
const COMPUTE_UNITS = 600_000;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = path.join(ROOT, 'pool-devnet-report.json');
const discriminator = (name) => createHash('sha256').update(name).digest().subarray(0, 8);
const INITIALIZE = discriminator('global:initialize');
const CONFIG_DISCRIMINATOR = discriminator('account:AmmConfig');
const POOL_DISCRIMINATOR = discriminator('account:PoolState');
const address = (value) => typeof value === 'string' ? value : value?.toBase58?.();
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const json = (value) => `${JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item, 2)}\n`;
const explorer = (value) => `https://explorer.solana.com/address/${address(value)}?cluster=devnet`;

function integer(value, label) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  throw new Error(`${label} must be an exact integer.`);
}

export function validatePoolConfig(config) {
  const expected = {
    version: 1, status: 'preparation-and-simulation-only', network: 'devnet',
    rpcUrl: DEVNET_RPC, expectedGenesisHash: DEVNET_GENESIS, commitment: COMMITMENT,
    owner: PRACTICE_PAYER,
    tokenA: { mint: SERVO_MINT, programId: TOKEN_2022_PROGRAM_ID.toBase58(), decimals: 6, amountRaw: '36000000000' },
    tokenB: { mint: NATIVE_MINT.toBase58(), programId: TOKEN_PROGRAM_ID.toBase58(), decimals: 9, amountRaw: '50000000' },
    pool: {
      programId: POOL_PROGRAM, feeAccount: FEE_ACCOUNT, ammConfig: CONFIG_ACCOUNT,
      configIndex: 0, tradeFeeRate: '2500', createPoolFeeLamports: '150000000',
      creatorFeeEnabled: false, startTime: '0',
    },
    budget: { maximumTotalDebitLamports: '300000000', minimumRemainingLamports: '100000000' },
    boundaries: {
      realMoneySpendingAuthorized: false, mainnetCreationAuthorized: false,
      financialCommitmentsAuthorized: false, broadcastEnabled: false,
    },
  };
  function check(actual, required, location) {
    for (const [key, value] of Object.entries(required)) {
      const field = `${location}${key}`;
      if (value !== null && typeof value === 'object') {
        assert(actual?.[key] && typeof actual[key] === 'object', `Missing practice setting: ${field}.`);
        check(actual[key], value, `${field}.`);
      } else assert(actual?.[key] === value, `The reviewed simulation setting changed: ${field}.`);
    }
  }
  check(config, expected, '');
  return MAX_TEST_SOL_BUDGET;
}

export function decodeCpmmConfig(data) {
  assert(Buffer.isBuffer(data) && data.length === 236, 'Unexpected CPMM config length.');
  assert(data.subarray(0, 8).equals(CONFIG_DISCRIMINATOR), 'Unexpected CPMM config discriminator.');
  assert(data[9] === 0 || data[9] === 1, 'Invalid config creation flag.');
  const value = {
    bump: data[8], disableCreatePool: data[9] !== 0, index: data.readUInt16LE(10),
    tradeFeeRate: data.readBigUInt64LE(12), protocolFeeRate: data.readBigUInt64LE(20),
    fundFeeRate: data.readBigUInt64LE(28), createPoolFeeLamports: data.readBigUInt64LE(36),
    protocolOwner: new PublicKey(data.subarray(44, 76)).toBase58(),
    fundOwner: new PublicKey(data.subarray(76, 108)).toBase58(),
    creatorFeeRate: data.readBigUInt64LE(108), creatorFeeShareRate: data.readBigUInt64LE(116),
  };
  assert(value.index === 0 && !value.disableCreatePool, 'The selected devnet config does not permit pool creation.');
  assert(value.tradeFeeRate === 2500n && value.createPoolFeeLamports === CREATION_FEE, 'The selected config fee has changed.');
  assert(value.protocolFeeRate + value.fundFeeRate <= 1_000_000n && value.creatorFeeRate <= 1_000_000n, 'Invalid config fee rates.');
  return value;
}

export function derivePoolAddresses(seed) {
  const owner = new PublicKey(PRACTICE_PAYER);
  const servoMint = new PublicKey(SERVO_MINT);
  const nativeMint = NATIVE_MINT;
  const program = new PublicKey(POOL_PROGRAM);
  const config = new PublicKey(CONFIG_ACCOUNT);
  const [derivedConfig] = PublicKey.findProgramAddressSync([Buffer.from('amm_config'), Buffer.from([0, 0])], program);
  assert(derivedConfig.equals(config), 'The pinned config does not match its canonical PDA.');
  const servoFirst = Buffer.compare(servoMint.toBuffer(), nativeMint.toBuffer()) < 0;
  const [token0Mint, token1Mint] = servoFirst ? [servoMint, nativeMint] : [nativeMint, servoMint];
  const [token0Program, token1Program] = servoFirst ? [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID] : [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID];
  const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, program)[0];
  const authority = pda(Buffer.from('vault_and_lp_mint_auth_seed'));
  const poolId = pda(Buffer.from('pool'), config.toBuffer(), token0Mint.toBuffer(), token1Mint.toBuffer());
  const lpMint = pda(Buffer.from('pool_lp_mint'), poolId.toBuffer());
  const result = {
    owner, servoMint, nativeMint, token0Mint, token1Mint, token0Program, token1Program,
    authority, poolId, lpMint,
    vault0: pda(Buffer.from('pool_vault'), poolId.toBuffer(), token0Mint.toBuffer()),
    vault1: pda(Buffer.from('pool_vault'), poolId.toBuffer(), token1Mint.toBuffer()),
    observationId: pda(Buffer.from('observation'), poolId.toBuffer()),
    issuerServoAccount: getAssociatedTokenAddressSync(servoMint, owner, false, TOKEN_2022_PROGRAM_ID),
    issuerLpAccount: getAssociatedTokenAddressSync(lpMint, owner, false, TOKEN_PROGRAM_ID),
    practiceRecipient: new PublicKey(PRACTICE_RECIPIENT),
    recipientServoAccount: getAssociatedTokenAddressSync(servoMint, new PublicKey(PRACTICE_RECIPIENT), false, TOKEN_2022_PROGRAM_ID),
  };
  if (seed !== undefined) {
    assert(typeof seed === 'string' && /^[\x20-\x7e]{1,32}$/.test(seed), 'Wrapped-SOL seed must be 1–32 printable ASCII bytes.');
    const wrappedSolAccount = new PublicKey(createHash('sha256').update(Buffer.concat([owner.toBuffer(), Buffer.from(seed), TOKEN_PROGRAM_ID.toBuffer()])).digest());
    assert(!Object.values(result).some((key) => key.equals(wrappedSolAccount)), 'Wrapped-SOL address collides with another practice address.');
    result.wrappedSolAccount = wrappedSolAccount;
  }
  return result;
}

export function validateTokenState({ mint, source }) {
  const keys = derivePoolAddresses();
  assert(mint?.address === SERVO_MINT && mint.ownerProgram === TOKEN_2022_PROGRAM_ID.toBase58(), 'Unexpected Servo mint or token program.');
  assert(mint.initialized === true && mint.decimals === 6 && integer(mint.supplyRaw, 'Mint supply') === EXPECTED_SUPPLY, 'Unexpected Servo initialization, decimals, or supply.');
  assert(mint.mintAuthority === PRACTICE_PAYER && mint.freezeAuthority === null, 'Servo mint/freeze authorities changed.');
  assert(Array.isArray(mint.extensions) && mint.extensions.length === 2 && new Set(mint.extensions).size === 2 &&
    mint.extensions.includes('MetadataPointer') && mint.extensions.includes('TokenMetadata'), 'Servo must retain only its two metadata extensions.');
  assert(mint.metadata?.mint === SERVO_MINT && mint.metadata.name === 'Servo (Devnet Test)' && mint.metadata.symbol === 'SRVOTEST' &&
    mint.metadata.updateAuthority === PRACTICE_PAYER && mint.metadataPointer?.authority === PRACTICE_PAYER &&
    mint.metadataPointer.metadataAddress === SERVO_MINT, 'Servo metadata or retained update authority changed.');
  assert(source?.address === keys.issuerServoAccount.toBase58() && source.ownerProgram === TOKEN_2022_PROGRAM_ID.toBase58() &&
    source.owner === PRACTICE_PAYER && source.mint === SERVO_MINT, 'The funding token account does not belong to the practice issuer and mint.');
  assert(source.initialized === true && source.frozen === false && source.delegate === null && source.closeAuthority === null, 'Unexpected funding account state or delegated authority.');
  assert(integer(source.amountRaw, 'Issuer token balance') >= SERVO_AMOUNT_RAW, 'The issuer has insufficient practice tokens for the proposed reserves.');
  return true;
}

export function validateBudget({ initialLamports, totalDebitLamports }) {
  const initial = integer(initialLamports, 'Initial test-SOL balance');
  const debit = integer(totalDebitLamports, 'Total test-SOL debit');
  assert(initial >= 0n && debit >= 0n && debit <= MAX_TEST_SOL_BUDGET, 'The rehearsal would exceed its 0.30 test-SOL budget.');
  assert(initial - debit >= MINIMUM_REMAINING_LAMPORTS, 'The rehearsal must leave at least 0.10 test SOL in the practice wallet.');
  return { totalDebitLamports: debit, remainingLamports: initial - debit };
}

function assertInstruction(instruction, expected, label) {
  assert(address(instruction.programId) === address(expected.programId), `Unexpected ${label} program.`);
  assert(Buffer.from(instruction.data).equals(Buffer.from(expected.data)), `Unexpected ${label} instruction or quantity.`);
  assert(instruction.keys.length === expected.keys.length && instruction.keys.every((key, index) =>
    address(key.pubkey) === address(expected.keys[index].pubkey) && key.isSigner === expected.keys[index].isSigner &&
    key.isWritable === expected.keys[index].isWritable), `Unexpected ${label} account, owner, authority, or writable/signer flag.`);
}

export function validatePoolInstructions(transaction, { wrappedSolRentLamports }) {
  const rent = integer(wrappedSolRentLamports, 'Wrapped-SOL rent');
  assert(rent > 0n && rent <= 10_000_000n, 'Unexpected wrapped-SOL account rent.');
  assert(address(transaction.feePayer) === PRACTICE_PAYER, 'The fee payer must be the practice issuer.');
  assert(Array.isArray(transaction.signatures) && transaction.signatures.every((entry) => entry.signature === null ||
    (entry.signature instanceof Uint8Array && entry.signature.every((byte) => byte === 0))), 'Only a fully unsigned transaction may be simulated.');
  const instructions = transaction.instructions;
  assert(Array.isArray(instructions) && instructions.length === 6, 'The unsigned pool transaction must contain exactly the reviewed six instructions.');
  assertInstruction(instructions[0], ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }), 'compute limit');
  assertInstruction(instructions[1], ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n }), 'zero priority price');
  let create;
  try { create = SystemInstruction.decodeCreateWithSeed(instructions[2]); }
  catch { throw new Error('Only the reviewed wrapped-SOL create-with-seed instruction is permitted.'); }
  const keys = derivePoolAddresses(create.seed);
  assertInstruction(instructions[2], SystemProgram.createAccountWithSeed({
    fromPubkey: keys.owner, basePubkey: keys.owner, seed: create.seed, newAccountPubkey: keys.wrappedSolAccount,
    lamports: Number(rent + WSOL_AMOUNT_RAW), space: 165, programId: TOKEN_PROGRAM_ID,
  }), 'wrapped-SOL creation');
  assertInstruction(instructions[3], createInitializeAccount3Instruction(keys.wrappedSolAccount, NATIVE_MINT, keys.owner, TOKEN_PROGRAM_ID), 'wrapped-SOL initialization');
  const initialize = instructions[4];
  assert(address(initialize.programId) === POOL_PROGRAM && initialize.data.length === 32 &&
    Buffer.from(initialize.data).subarray(0, 8).equals(INITIALIZE), 'Only legacy devnet CPMM initialization with no creator fee is permitted.');
  const amount0 = keys.token0Mint.equals(keys.servoMint) ? SERVO_AMOUNT_RAW : WSOL_AMOUNT_RAW;
  const amount1 = keys.token1Mint.equals(keys.servoMint) ? SERVO_AMOUNT_RAW : WSOL_AMOUNT_RAW;
  const data = Buffer.from(initialize.data);
  assert(data.readBigUInt64LE(8) === amount0 && data.readBigUInt64LE(16) === amount1 && data.readBigUInt64LE(24) === 0n,
    'The sorted reserve quantities or pool start time changed.');
  const token0Source = keys.token0Mint.equals(keys.servoMint) ? keys.issuerServoAccount : keys.wrappedSolAccount;
  const token1Source = keys.token1Mint.equals(keys.servoMint) ? keys.issuerServoAccount : keys.wrappedSolAccount;
  const expectedKeys = [
    [keys.owner, true, false], [new PublicKey(CONFIG_ACCOUNT), false, false], [keys.authority, false, false],
    [keys.poolId, false, true], [keys.token0Mint, false, false], [keys.token1Mint, false, false],
    [keys.lpMint, false, true], [token0Source, false, true], [token1Source, false, true],
    [keys.issuerLpAccount, false, true], [keys.vault0, false, true], [keys.vault1, false, true],
    [new PublicKey(FEE_ACCOUNT), false, true], [keys.observationId, false, true],
    [TOKEN_PROGRAM_ID, false, false], [keys.token0Program, false, false], [keys.token1Program, false, false],
    [ASSOCIATED_TOKEN_PROGRAM_ID, false, false], [SystemProgram.programId, false, false], [SYSVAR_RENT_PUBKEY, false, false],
  ];
  assert(initialize.keys.length === expectedKeys.length && expectedKeys.every(([pubkey, signer, writable], index) =>
    address(initialize.keys[index].pubkey) === address(pubkey) && initialize.keys[index].isSigner === signer &&
    initialize.keys[index].isWritable === writable), 'A CPMM config, fee destination, vault, mint, account, or authority was substituted.');
  assertInstruction(instructions[5], createCloseAccountInstruction(keys.wrappedSolAccount, keys.owner, keys.owner, [], TOKEN_PROGRAM_ID), 'wrapped-SOL refund');
  const message = transaction.compileMessage();
  assert(message.header.numRequiredSignatures === 1 && address(message.accountKeys[0]) === PRACTICE_PAYER, 'The practice payer must be the only required signer.');
  return {
    instructionCount: instructions.length, poolId: keys.poolId.toBase58(), wrappedSolAccount: keys.wrappedSolAccount.toBase58(),
    token0Mint: keys.token0Mint.toBase58(), token1Mint: keys.token1Mint.toBase58(), amount0Raw: amount0.toString(), amount1Raw: amount1.toString(),
    creatorFeeEnabled: false, requiredSignatures: 1, presentSignatures: 0,
  };
}

export async function buildUnsignedPoolTransaction({ wrappedSolRentLamports, recentBlockhash, seed = randomBytes(16).toString('hex') }) {
  const rent = integer(wrappedSolRentLamports, 'Wrapped-SOL rent');
  const keys = derivePoolAddresses(seed);
  const sdk = await import('@raydium-io/raydium-sdk-v2');
  const { default: BN } = await import('bn.js');
  const sdkKeys = sdk.getCreatePoolKeys({
    programId: new PublicKey(POOL_PROGRAM), configId: new PublicKey(CONFIG_ACCOUNT), mintA: keys.token0Mint, mintB: keys.token1Mint,
  });
  for (const [sdkField, field] of [['poolId', 'poolId'], ['authority', 'authority'], ['lpMint', 'lpMint'], ['vaultA', 'vault0'], ['vaultB', 'vault1'], ['observationId', 'observationId']]) {
    assert(sdkKeys[sdkField].equals(keys[field]), 'SDK pool derivation differs from the independently derived practice address.');
  }
  const amount0 = keys.token0Mint.equals(keys.servoMint) ? SERVO_AMOUNT_RAW : WSOL_AMOUNT_RAW;
  const amount1 = keys.token1Mint.equals(keys.servoMint) ? SERVO_AMOUNT_RAW : WSOL_AMOUNT_RAW;
  const poolInstruction = sdk.makeCreateCpmmPoolInInstruction(
    new PublicKey(POOL_PROGRAM), keys.owner, new PublicKey(CONFIG_ACCOUNT), keys.authority, keys.poolId,
    keys.token0Mint, keys.token1Mint, keys.lpMint,
    keys.token0Mint.equals(keys.servoMint) ? keys.issuerServoAccount : keys.wrappedSolAccount,
    keys.token1Mint.equals(keys.servoMint) ? keys.issuerServoAccount : keys.wrappedSolAccount,
    keys.issuerLpAccount, keys.vault0, keys.vault1, new PublicKey(FEE_ACCOUNT),
    keys.token0Program, keys.token1Program, keys.observationId,
    new BN(amount0.toString()), new BN(amount1.toString()), new BN(0),
  );
  const transaction = new Transaction({ feePayer: keys.owner, recentBlockhash }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n }),
    SystemProgram.createAccountWithSeed({ fromPubkey: keys.owner, basePubkey: keys.owner, seed,
      newAccountPubkey: keys.wrappedSolAccount, lamports: Number(rent + WSOL_AMOUNT_RAW), space: 165, programId: TOKEN_PROGRAM_ID }),
    createInitializeAccount3Instruction(keys.wrappedSolAccount, NATIVE_MINT, keys.owner, TOKEN_PROGRAM_ID),
    poolInstruction,
    createCloseAccountInstruction(keys.wrappedSolAccount, keys.owner, keys.owner, [], TOKEN_PROGRAM_ID),
  );
  validatePoolInstructions(transaction, { wrappedSolRentLamports: rent });
  return { transaction, addresses: keys };
}

export async function main(args = process.argv.slice(2)) {
  if (args.length === 0 || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    console.log(`Servo pool rehearsal — preparation and unsigned simulation only

Usage: node pool-devnet.mjs <status|simulate|--help>
  status    Read devnet program, config, token, balance, and proposed pool state.
  simulate  Build and simulate an unsigned 36,000 SRVOTEST / 0.05 test-SOL pool.

No keys are opened, no transaction is signed, and nothing is broadcast.
The simulation writes only pool-devnet-report.json, a public local report.
No real pool or transaction signature is produced. No additional options.`);
    return;
  }
  if (args.length !== 1 || !['status', 'simulate'].includes(args[0])) {
    throw new Error('Unknown command or option. Only status, simulate, and --help are accepted; sending is unavailable.');
  }
  return runPool(args[0]);
}

function serializeKeys(keys) {
  return Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, key.toBase58()]));
}

function tokenAccountSummary(key, info, program) {
  const account = unpackAccount(key, info, program);
  return {
    address: key.toBase58(), ownerProgram: info.owner.toBase58(), mint: account.mint.toBase58(), owner: account.owner.toBase58(),
    amountRaw: account.amount.toString(), initialized: account.isInitialized, frozen: account.isFrozen,
    delegate: account.delegate?.toBase58() ?? null, closeAuthority: account.closeAuthority?.toBase58() ?? null,
  };
}

async function readState(connection, keys, { minContextSlot, requirePoolAbsent = true } = {}) {
  const names = ['program', 'config', 'creationFeeAccount', 'servoMint', 'nativeMint', 'owner', 'issuerServoAccount', 'recipientServoAccount',
    'poolId', 'lpMint', 'vault0', 'vault1', 'observationId', 'issuerLpAccount'];
  const addresses = [new PublicKey(POOL_PROGRAM), new PublicKey(CONFIG_ACCOUNT), new PublicKey(FEE_ACCOUNT),
    keys.servoMint, keys.nativeMint, keys.owner, keys.issuerServoAccount, keys.recipientServoAccount,
    keys.poolId, keys.lpMint, keys.vault0, keys.vault1, keys.observationId, keys.issuerLpAccount];
  const result = await connection.getMultipleAccountsInfoAndContext(addresses, { commitment: COMMITMENT, minContextSlot });
  const accounts = Object.fromEntries(names.map((name, index) => [name, result.value[index]]));
  assert(accounts.program?.executable === true && accounts.program.owner.toBase58() === 'BPFLoaderUpgradeab1e11111111111111111111111', 'The pinned devnet CPMM program is missing or not executable.');
  assert(accounts.config?.owner.equals(new PublicKey(POOL_PROGRAM)) && !accounts.config.executable, 'The selected config is not owned by the pinned devnet CPMM program.');
  const config = decodeCpmmConfig(accounts.config.data);
  assert(accounts.owner?.owner.equals(SystemProgram.programId) && !accounts.owner.executable, 'The practice payer must be a normal system wallet.');
  const payerLamports = integer(accounts.owner.lamports, 'Observed payer lamports');
  assert(accounts.creationFeeAccount?.owner.equals(TOKEN_PROGRAM_ID), 'The pinned creation-fee receiver is not a classic token account.');
  const fee = unpackAccount(new PublicKey(FEE_ACCOUNT), accounts.creationFeeAccount, TOKEN_PROGRAM_ID);
  assert(fee.mint.equals(NATIVE_MINT) && fee.isNative && fee.isInitialized && !fee.isFrozen, 'The pinned fee account must be an initialized native-SOL token account.');
  const native = unpackMint(NATIVE_MINT, accounts.nativeMint, TOKEN_PROGRAM_ID);
  assert(native.isInitialized && native.decimals === 9 && native.freezeAuthority === null, 'Unexpected devnet native-SOL mint state.');
  const mint = unpackMint(keys.servoMint, accounts.servoMint, TOKEN_2022_PROGRAM_ID);
  const metadataBytes = getExtensionData(ExtensionType.TokenMetadata, mint.tlvData);
  const metadata = metadataBytes ? unpackMetadata(metadataBytes) : null;
  const pointer = getMetadataPointerState(mint);
  const mintSummary = {
    address: SERVO_MINT, ownerProgram: accounts.servoMint.owner.toBase58(), initialized: mint.isInitialized,
    decimals: mint.decimals, supplyRaw: mint.supply.toString(), mintAuthority: mint.mintAuthority?.toBase58() ?? null,
    freezeAuthority: mint.freezeAuthority?.toBase58() ?? null,
    extensions: getExtensionTypes(mint.tlvData).map((extension) => ExtensionType[extension]),
    metadata: metadata ? {
      mint: metadata.mint.toBase58(), name: metadata.name, symbol: metadata.symbol, uri: metadata.uri,
      updateAuthority: metadata.updateAuthority?.toBase58() ?? null,
    } : null,
    metadataPointer: pointer ? { authority: pointer.authority?.toBase58() ?? null, metadataAddress: pointer.metadataAddress?.toBase58() ?? null } : null,
  };
  const source = tokenAccountSummary(keys.issuerServoAccount, accounts.issuerServoAccount, TOKEN_2022_PROGRAM_ID);
  validateTokenState({ mint: mintSummary, source });
  const recipient = tokenAccountSummary(keys.recipientServoAccount, accounts.recipientServoAccount, TOKEN_2022_PROGRAM_ID);
  assert(recipient.owner === PRACTICE_RECIPIENT && recipient.mint === SERVO_MINT && recipient.ownerProgram === TOKEN_2022_PROGRAM_ID.toBase58() &&
    recipient.initialized && !recipient.frozen && recipient.delegate === null && recipient.closeAuthority === null &&
    recipient.amountRaw === '6000000', 'The original second practice wallet must retain its six tokens and expected account settings.');
  const proposedAccounts = ['poolId', 'lpMint', 'vault0', 'vault1', 'observationId', 'issuerLpAccount'];
  if (requirePoolAbsent) assert(proposedAccounts.every((name) => accounts[name] === null), 'The proposed pool or one of its derived accounts already exists. No simulation will create a duplicate.');
  return {
    slot: result.context.slot, payerLamports: payerLamports.toString(), mint: mintSummary, source, recipient,
    program: { address: POOL_PROGRAM, executable: true, owner: accounts.program.owner.toBase58() },
    ammConfig: { address: CONFIG_ACCOUNT, ...config, creatorFeeEnabledInProposal: false },
    feeReceiver: { address: FEE_ACCOUNT, ownerProgram: TOKEN_PROGRAM_ID.toBase58(), mint: fee.mint.toBase58() },
    proposedPoolExists: accounts.poolId !== null,
    proposedAccountsExist: Object.fromEntries(proposedAccounts.map((name) => [name, accounts[name] !== null])),
  };
}

/** Public-account inspection shared with the separately authorized creation tool. */
export async function readPoolPreparationState(connection, options = {}) {
  assert(connection.rpcEndpoint === DEVNET_RPC, 'Public pool inspection accepts only the pinned devnet RPC.');
  return readState(connection, derivePoolAddresses(), options);
}

/** Return the same checked unsigned simulation without writing the CLI report. */
export async function prepareUnsignedPoolSimulation() {
  return runPool('simulate', { returnPrepared: true, saveReport: false });
}

async function writeReport(report) {
  try {
    const existing = await fs.lstat(REPORT_PATH);
    assert(existing.isFile() && !existing.isSymbolicLink(), 'The report destination must be a regular local file.');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = `${REPORT_PATH}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o644);
  try { await handle.writeFile(json(report)); await handle.sync(); }
  finally { await handle.close(); }
  try { await fs.rename(temporary, REPORT_PATH); }
  catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
}

function simulationAccount(value) {
  if (value === null) return null;
  assert(value && Array.isArray(value.data) && value.data[1] === 'base64', 'Unexpected simulation account encoding.');
  return { ...value, owner: new PublicKey(value.owner), data: Buffer.from(value.data[0], 'base64') };
}

export function isClosedSimulationAccount(account) {
  return account === null || Boolean(account && account.lamports === 0 && address(account.owner) === SystemProgram.programId.toBase58() &&
    account.data instanceof Uint8Array && account.data.byteLength === 0 && account.executable === false);
}

async function inspectSimulation({ response, keys, before, networkFeeLamports, rentMinimums }) {
  assert(response.value.err === null, `Unsigned simulation failed: ${JSON.stringify(response.value.err)}.`);
  assert(Array.isArray(response.value.accounts) && response.value.accounts.length === 11, 'Simulation did not return every requested proof account.');
  const names = ['owner', 'poolId', 'vault0', 'vault1', 'lpMint', 'issuerLpAccount', 'observationId',
    'wrappedSolAccount', 'issuerServoAccount', 'servoMint', 'creationFeeAccount'];
  const accounts = Object.fromEntries(names.map((name, index) => [name, simulationAccount(response.value.accounts[index])]));
  const { CpmmPoolInfoLayout } = await import('@raydium-io/raydium-sdk-v2');
  const pool = accounts.poolId;
  assert(pool?.owner.equals(new PublicKey(POOL_PROGRAM)) && pool.data.length === CpmmPoolInfoLayout.span &&
    pool.data.subarray(0, 8).equals(POOL_DISCRIMINATOR), 'Simulation did not produce the expected CPMM pool account.');
  const state = CpmmPoolInfoLayout.decode(pool.data);
  for (const [field, expected] of [
    ['configId', new PublicKey(CONFIG_ACCOUNT)], ['poolCreator', keys.owner], ['vaultA', keys.vault0], ['vaultB', keys.vault1],
    ['mintLp', keys.lpMint], ['mintA', keys.token0Mint], ['mintB', keys.token1Mint],
    ['mintProgramA', keys.token0Program], ['mintProgramB', keys.token1Program], ['observationId', keys.observationId],
  ]) assert(state[field].equals(expected), `Simulated pool ${field} differs from the reviewed proposal.`);
  assert(state.status === 0 && state.enableCreatorFee === false && state.feeOn === 0, 'Simulated pool operation flags or creator-fee setting changed.');
  assert(state.lpDecimals === 9 && state.mintDecimalA === (keys.token0Mint.equals(keys.servoMint) ? 6 : 9) &&
    state.mintDecimalB === (keys.token1Mint.equals(keys.servoMint) ? 6 : 9), 'Simulated pool decimal settings differ.');
  const vault0 = unpackAccount(keys.vault0, accounts.vault0, keys.token0Program);
  const vault1 = unpackAccount(keys.vault1, accounts.vault1, keys.token1Program);
  for (const [vault, mint, amount] of [
    [vault0, keys.token0Mint, keys.token0Mint.equals(keys.servoMint) ? SERVO_AMOUNT_RAW : WSOL_AMOUNT_RAW],
    [vault1, keys.token1Mint, keys.token1Mint.equals(keys.servoMint) ? SERVO_AMOUNT_RAW : WSOL_AMOUNT_RAW],
  ]) assert(vault.owner.equals(keys.authority) && vault.mint.equals(mint) && vault.amount === amount &&
    vault.isInitialized && !vault.isFrozen && vault.delegate === null, 'Simulated vault ownership, mint, reserve amount, or state changed.');
  const lpMint = unpackMint(keys.lpMint, accounts.lpMint, TOKEN_PROGRAM_ID);
  const lpAccount = unpackAccount(keys.issuerLpAccount, accounts.issuerLpAccount, TOKEN_PROGRAM_ID);
  assert(lpMint.isInitialized && lpMint.decimals === 9 && lpMint.mintAuthority?.equals(keys.authority) && lpMint.freezeAuthority === null &&
    lpAccount.owner.equals(keys.owner) && lpAccount.mint.equals(keys.lpMint) && lpAccount.amount === lpMint.supply &&
    BigInt(state.lpAmount.toString()) === lpMint.supply + 100n, 'Simulated LP ownership or minimum-liquidity accounting differs.');
  const temporary = accounts.wrappedSolAccount;
  assert(isClosedSimulationAccount(temporary), 'The temporary wrapped-SOL account was not closed and refunded in simulation.');
  const source = unpackAccount(keys.issuerServoAccount, accounts.issuerServoAccount, TOKEN_2022_PROGRAM_ID);
  const mint = unpackMint(keys.servoMint, accounts.servoMint, TOKEN_2022_PROGRAM_ID);
  assert(source.owner.equals(keys.owner) && source.mint.equals(keys.servoMint) &&
    source.amount === BigInt(before.source.amountRaw) - SERVO_AMOUNT_RAW && mint.supply === EXPECTED_SUPPLY,
    'The simulated issuer token debit or unchanged supply is incorrect.');
  assert(accounts.owner?.owner.equals(SystemProgram.programId), 'Simulation did not return the expected payer wallet.');
  const actualRents = {
    poolState: BigInt(accounts.poolId.lamports),
    vault0: BigInt(accounts.vault0.lamports) - (keys.token0Mint.equals(NATIVE_MINT) ? WSOL_AMOUNT_RAW : 0n),
    vault1: BigInt(accounts.vault1.lamports) - (keys.token1Mint.equals(NATIVE_MINT) ? WSOL_AMOUNT_RAW : 0n),
    lpMint: BigInt(accounts.lpMint.lamports), observation: BigInt(accounts.observationId.lamports),
    issuerLpAccount: BigInt(accounts.issuerLpAccount.lamports),
  };
  for (const [name, rent] of Object.entries(actualRents)) assert(rent === rentMinimums[name], `Simulated ${name} rent differs from the live estimate.`);
  const rentCreatedLamports = Object.values(actualRents).reduce((sum, rent) => sum + rent, 0n);
  const simulatedPostLamports = integer(accounts.owner.lamports, 'Simulated payer lamports');
  // Solana simulation's payer balance already includes the network fee.
  const totalDebitLamports = BigInt(before.payerLamports) - simulatedPostLamports;
  const expectedDebitLamports = CREATION_FEE + WSOL_AMOUNT_RAW + rentCreatedLamports + networkFeeLamports;
  assert(totalDebitLamports === expectedDebitLamports, 'The simulation payer debit does not reconcile with reserves, creation fee, live rent, and one network fee.');
  const budget = validateBudget({ initialLamports: before.payerLamports, totalDebitLamports });
  const allowed = new Set([POOL_PROGRAM, SystemProgram.programId.toBase58(), TOKEN_PROGRAM_ID.toBase58(),
    TOKEN_2022_PROGRAM_ID.toBase58(), ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58()]);
  for (const line of response.value.logs ?? []) {
    const match = /^Program (\w+) invoke/.exec(line);
    assert(!match || allowed.has(match[1]), 'An unexpected program was invoked during simulation.');
  }
  return {
    payerPostLamports: simulatedPostLamports.toString(), totalDebitLamports: budget.totalDebitLamports.toString(),
    remainingLamports: budget.remainingLamports.toString(), includesNetworkFee: true,
    creationFeeLamports: CREATION_FEE.toString(), reserveLamports: WSOL_AMOUNT_RAW.toString(),
    networkFeeLamports: networkFeeLamports.toString(), rentCreatedLamports: rentCreatedLamports.toString(), rentByAccount: actualRents,
    creatorFeeEnabled: false, poolStatus: state.status, issuerTokenPostBalanceRaw: source.amount.toString(),
    token0ReserveRaw: vault0.amount.toString(), token1ReserveRaw: vault1.amount.toString(),
    issuerLpBalanceRaw: lpAccount.amount.toString(), lockedLpBaseUnits: '100', temporaryWrappedSolAccountClosed: true,
    temporaryWrappedSolClosureRepresentation: temporary === null ? 'missing-account' : 'empty-zero-lamport-system-account',
  };
}

async function runPool(command, { returnPrepared = false, saveReport = true } = {}) {
  const configPath = path.join(ROOT, 'pool-config.json');
  const configFile = await fs.lstat(configPath);
  assert(configFile.isFile() && !configFile.isSymbolicLink(), 'Pool configuration must be a regular local file, not a symbolic link.');
  const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  validatePoolConfig(config);
  const connection = new Connection(DEVNET_RPC, { commitment: COMMITMENT, disableRetryOnRateLimit: true });
  const genesis = await connection.getGenesisHash();
  assert(genesis === DEVNET_GENESIS, 'The pinned RPC did not return the expected devnet genesis hash.');
  const keys = derivePoolAddresses();
  const before = await readState(connection, keys);
  const report = {
    version: 1, recordType: 'unsigned-devnet-pool-simulation', mode: 'preparation-and-simulation-only',
    checkedAt: new Date().toISOString(), network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: genesis, commitment: COMMITMENT,
    stage: 'public-state-checked', financialValue: 'none', signingPerformed: false, broadcastPerformed: false,
    actualPoolCreatedByThisCommand: false, transactionSignature: null,
    proposal: {
      owner: PRACTICE_PAYER, poolProgram: POOL_PROGRAM, feeAccount: FEE_ACCOUNT, ammConfig: CONFIG_ACCOUNT,
      servoMint: SERVO_MINT, servoAmountRaw: SERVO_AMOUNT_RAW.toString(), servoAmountDisplay: '36000.000000',
      nativeMint: NATIVE_MINT.toBase58(), wrappedSolAmountRaw: WSOL_AMOUNT_RAW.toString(), testSolAmountDisplay: '0.050000000',
      tradeFeeRate: '2500', tradeFeeDenominator: '1000000', creatorFeeEnabled: false,
      maximumTotalDebitLamports: MAX_TEST_SOL_BUDGET.toString(), minimumRemainingLamports: MINIMUM_REMAINING_LAMPORTS.toString(),
      proposedPoolId: keys.poolId.toBase58(), proposedPoolExplorer: explorer(keys.poolId), addresses: serializeKeys(keys),
    },
    before, simulation: null, after: null, actualStateUnchanged: null,
    notice: 'Public-key-only rehearsal. Simulation account changes are hypothetical and are not committed to Solana. No pool creation, signing, broadcast, real-money spending, or transaction signature is produced by this command.',
  };
  if (command === 'status') { console.log(json(report)); return report; }
  try {
    const { CpmmPoolInfoLayout } = await import('@raydium-io/raydium-sdk-v2');
    assert(CpmmPoolInfoLayout.span === 637, 'The pinned SDK pool layout changed.');
    const sizes = { poolState: 637, vault0: 165, vault1: 165, lpMint: 82, observation: 4075, issuerLpAccount: 165, temporaryWrappedSol: 165 };
    const rentEntries = await Promise.all([...new Set(Object.values(sizes))].map(async (size) =>
      [size, BigInt(await connection.getMinimumBalanceForRentExemption(size, COMMITMENT))]));
    const rentForSize = new Map(rentEntries);
    const rentMinimums = Object.fromEntries(Object.entries(sizes).map(([name, size]) => [name, rentForSize.get(size)]));
    const latest = await connection.getLatestBlockhash(COMMITMENT);
    const built = await buildUnsignedPoolTransaction({ wrappedSolRentLamports: rentMinimums.temporaryWrappedSol, recentBlockhash: latest.blockhash });
    assert(await connection.getAccountInfo(built.addresses.wrappedSolAccount, COMMITMENT) === null, 'The proposed temporary wrapped-SOL account already exists.');
    const instructionCheck = validatePoolInstructions(built.transaction, { wrappedSolRentLamports: rentMinimums.temporaryWrappedSol });
    const message = new TransactionMessage({ payerKey: keys.owner, recentBlockhash: latest.blockhash,
      instructions: built.transaction.instructions }).compileToV0Message();
    const unsigned = new VersionedTransaction(message);
    assert(unsigned.signatures.length === 1 && unsigned.signatures.every((signature) => signature.every((byte) => byte === 0)), 'The simulated transaction must have one entirely empty signature slot.');
    const feeResult = await connection.getFeeForMessage(message, COMMITMENT);
    assert(feeResult.value !== null, 'The devnet RPC could not estimate the unsigned network fee.');
    const networkFeeLamports = BigInt(feeResult.value);
    const peakDebit = CREATION_FEE + WSOL_AMOUNT_RAW + networkFeeLamports + Object.values(rentMinimums).reduce((sum, rent) => sum + rent, 0n);
    validateBudget({ initialLamports: before.payerLamports, totalDebitLamports: peakDebit });
    report.instructionCheck = instructionCheck;
    report.feeEstimates = {
      creationFeeLamports: CREATION_FEE.toString(), reserveLamports: WSOL_AMOUNT_RAW.toString(), networkFeeLamports: networkFeeLamports.toString(),
      liveRentMinimums: rentMinimums, conservativePeakDebitLamports: peakDebit.toString(),
      temporaryRentRefundExpectedLamports: rentMinimums.temporaryWrappedSol.toString(),
    };
    const accountNames = ['owner', 'poolId', 'vault0', 'vault1', 'lpMint', 'issuerLpAccount', 'observationId',
      'wrappedSolAccount', 'issuerServoAccount', 'servoMint'];
    const simulationAddresses = [...accountNames.map((name) => built.addresses[name].toBase58()), FEE_ACCOUNT];
    const response = await connection.simulateTransaction(unsigned, {
      sigVerify: false, replaceRecentBlockhash: true, commitment: COMMITMENT, minContextSlot: before.slot,
      accounts: { encoding: 'base64', addresses: simulationAddresses },
    });
    report.simulation = {
      sigVerify: false, replaceRecentBlockhash: true, unsigned: true, contextSlot: response.context.slot,
      err: response.value.err, unitsConsumed: response.value.unitsConsumed ?? null, logs: response.value.logs ?? [],
    };
    report.simulation.validatedResult = await inspectSimulation({ response, keys: built.addresses, before, networkFeeLamports, rentMinimums });
    const after = await readState(connection, keys, { minContextSlot: Math.max(before.slot, response.context.slot), requirePoolAbsent: false });
    report.after = after;
    report.actualStateUnchanged = {
      payerBalance: after.payerLamports === before.payerLamports,
      issuerTokenBalance: after.source.amountRaw === before.source.amountRaw,
      recipientTokenBalance: after.recipient.amountRaw === before.recipient.amountRaw,
      tokenSupply: after.mint.supplyRaw === before.mint.supplyRaw,
      poolAndDerivedAccountsStillAbsent: Object.values(after.proposedAccountsExist).every((exists) => !exists),
    };
    assert(Object.values(report.actualStateUnchanged).every(Boolean), 'Actual public state changed between reads; review the report and rerun preparation before drawing conclusions.');
    report.stage = 'unsigned-simulation-successful';
    report.checkedAt = new Date().toISOString();
    if (saveReport) await writeReport(report);
    console.log('Unsigned devnet pool simulation succeeded. No pool was created or transaction signed or broadcast.');
    console.log('Proposed pool:', keys.poolId.toBase58());
    console.log('Hypothetical total debit, including one network fee:', report.simulation.validatedResult.totalDebitLamports, 'lamports');
    console.log('Actual wallet balances and pool absence were rechecked unchanged.');
    if (saveReport) console.log('Public simulation report:', REPORT_PATH);
    return returnPrepared ? {
      report, transaction: unsigned, legacyTransaction: built.transaction, addresses: built.addresses,
      blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight,
      wrappedSolRentLamports: rentMinimums.temporaryWrappedSol,
    } : report;
  } catch (error) {
    report.stage = 'preparation-or-simulation-failed';
    report.failureReason = error.message;
    report.checkedAt = new Date().toISOString();
    if (saveReport) await writeReport(report);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error('Pool preparation stopped:', error.message); process.exitCode = 1; });
}
