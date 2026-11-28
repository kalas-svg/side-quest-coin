import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  PublicKey, SystemProgram, SystemInstruction, ComputeBudgetProgram,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, NATIVE_MINT,
  createInitializeAccount3Instruction, createCloseAccountInstruction,
  createApproveInstruction, createSetAuthorityInstruction, AuthorityType,
} from '@solana/spl-token';
import {
  DEVNET_RPC, DEVNET_GENESIS, POOL_PROGRAM, FEE_ACCOUNT, CONFIG_ACCOUNT,
  SERVO_MINT, PRACTICE_PAYER, SERVO_AMOUNT_RAW, WSOL_AMOUNT_RAW,
  MAX_TEST_SOL_BUDGET, validatePoolConfig, decodeCpmmConfig,
  buildUnsignedPoolTransaction, validatePoolInstructions, validateBudget,
  validateTokenState, isClosedSimulationAccount, main,
} from '../pool-devnet.mjs';

const config = JSON.parse(await fs.readFile(new URL('../pool-config.json', import.meta.url), 'utf8'));
const rent = 2_039_280;
const fixture = {
  wrappedSolRentLamports: rent,
  recentBlockhash: '11111111111111111111111111111111',
  seed: 'pool-guard-offline-fixture',
};
const payer = new PublicKey('7BskwAmrZY57pMbaAkeLYfpd3o63TCEETMgtq1b84RLY');
const servoMint = new PublicKey('EWGHg5JoxernTPC1KkACMhwd1FbkgZAuYddpCoaxm1aJ');
const other = new PublicKey('9o7xP6tgeBoT3xi4WeUDZCDfRQtMXoVZQmfUVTjopMTf');
const poolProgram = new PublicKey('DRaycpLY18LhpbydsBWbVJtxpNv9oXPgjRSfpF2bWpYb');

async function built() {
  return buildUnsignedPoolTransaction(fixture);
}

async function rejectsMutation(mutate) {
  const result = await built();
  await mutate(result.transaction, result.addresses);
  await assert.rejects(async () => validatePoolInstructions(result.transaction, { wrappedSolRentLamports: rent }));
}

const poolIndex = (tx) => tx.instructions.findIndex((ix) => ix.programId.equals(poolProgram));
const wrapIndex = (tx) => tx.instructions.findIndex((ix) => ix.programId.equals(SystemProgram.programId));
const initIndex = (tx) => tx.instructions.findIndex((ix) => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 18);
const closeIndex = (tx) => tx.instructions.findIndex((ix) => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data[0] === 9);

test('pool preparation pins devnet, its Raydium deployment, selected deposits and ceiling', () => {
  assert.equal(DEVNET_RPC, 'https://api.devnet.solana.com');
  assert.equal(DEVNET_GENESIS, 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
  assert.equal(String(POOL_PROGRAM), poolProgram.toBase58());
  assert.equal(String(FEE_ACCOUNT), '3oE58BKVt8KuYkGxx8zBojugnymWmBiyafWgMrnb6eYy');
  assert.equal(String(CONFIG_ACCOUNT), '5MxLgy9oPdTC3YgkiePHqr3EoCRD9uLVYRQS2ANAs7wy');
  assert.equal(String(SERVO_MINT), servoMint.toBase58());
  assert.equal(String(PRACTICE_PAYER), payer.toBase58());
  assert.equal(BigInt(SERVO_AMOUNT_RAW), 36_000_000_000n);
  assert.equal(BigInt(WSOL_AMOUNT_RAW), 50_000_000n);
  assert.equal(BigInt(MAX_TEST_SOL_BUDGET), 300_000_000n);
  assert.doesNotThrow(() => validatePoolConfig(config));
});

const rejectedConfigChanges = [
  ['mainnet', (c) => { c.network = 'mainnet-beta'; }],
  ['alternate RPC', (c) => { c.rpcUrl = 'https://api.mainnet-beta.solana.com'; }],
  ['different genesis', (c) => { c.expectedGenesisHash = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'; }],
  ['weaker commitment', (c) => { c.commitment = 'processed'; }],
  ['unrelated owner', (c) => { c.owner = other.toBase58(); }],
  ['unrelated token', (c) => { c.tokenA.mint = other.toBase58(); }],
  ['wrong Servo token program', (c) => { c.tokenA.programId = TOKEN_PROGRAM_ID.toBase58(); }],
  ['wrong Servo decimals', (c) => { c.tokenA.decimals = 9; }],
  ['larger Servo deposit', (c) => { c.tokenA.amountRaw = '36000000001'; }],
  ['numeric Servo deposit', (c) => { c.tokenA.amountRaw = 36000000000; }],
  ['different quote asset', (c) => { c.tokenB.mint = other.toBase58(); }],
  ['wrong wrapped SOL program', (c) => { c.tokenB.programId = TOKEN_2022_PROGRAM_ID.toBase58(); }],
  ['wrong wrapped SOL decimals', (c) => { c.tokenB.decimals = 6; }],
  ['larger test SOL deposit', (c) => { c.tokenB.amountRaw = '50000001'; }],
  ['mainnet pool program', (c) => { c.pool.programId = 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'; }],
  ['mainnet pool fee recipient', (c) => { c.pool.feeAccount = 'DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8'; }],
  ['different AMM config', (c) => { c.pool.ammConfig = other.toBase58(); }],
  ['different fee index', (c) => { c.pool.configIndex = 1; }],
  ['different trade fee', (c) => { c.pool.tradeFeeRate = '10000'; }],
  ['different pool creation charge', (c) => { c.pool.createPoolFeeLamports = '150000001'; }],
  ['creator fee enabled', (c) => { c.pool.creatorFeeEnabled = true; }],
  ['different opening time', (c) => { c.pool.startTime = '1'; }],
  ['raised total budget', (c) => { c.budget.maximumTotalDebitLamports = '300000001'; }],
  ['removed fee reserve', (c) => { c.budget.minimumRemainingLamports = '0'; }],
  ...['realMoneySpendingAuthorized', 'mainnetCreationAuthorized', 'financialCommitmentsAuthorized', 'broadcastEnabled']
    .map((key) => [key, (c) => { c.boundaries[key] = true; }]),
  ['missing broadcast guard', (c) => { delete c.boundaries.broadcastEnabled; }],
];

for (const [label, mutate] of rejectedConfigChanges) {
  test(`pool settings reject ${label}`, () => {
    const changed = structuredClone(config);
    mutate(changed);
    assert.throws(() => validatePoolConfig(changed));
  });
}

test('offline build stays unsigned and maps deposits to binary-sorted mint addresses', async () => {
  const { transaction } = await built();
  await validatePoolInstructions(transaction, { wrappedSolRentLamports: rent });
  assert(transaction.feePayer.equals(payer));
  for (const signature of transaction.signatures) assert.equal(signature.signature, null);
  const ix = transaction.instructions[poolIndex(transaction)];
  assert.deepEqual(ix.data.subarray(0, 8), Buffer.from([175, 175, 109, 31, 13, 152, 155, 237]));
  assert.equal(ix.data.length, 32);
  const sorted = [servoMint, NATIVE_MINT].sort((a, b) => Buffer.compare(a.toBuffer(), b.toBuffer()));
  for (let i = 0; i < 2; i++) {
    assert(ix.keys[4 + i].pubkey.equals(sorted[i]));
    const amount = sorted[i].equals(servoMint) ? 36_000_000_000n : 50_000_000n;
    assert.equal(ix.data.readBigUInt64LE(8 + 8 * i), amount);
  }
  assert.equal(ix.data.readBigUInt64LE(24), 0n);
});

test('wrapped SOL funding has the exact deposit, rent, token owner and refund address', async () => {
  const { transaction } = await built();
  const create = SystemInstruction.decodeCreateWithSeed(transaction.instructions[wrapIndex(transaction)]);
  assert(create.fromPubkey.equals(payer));
  assert(create.basePubkey.equals(payer));
  assert.equal(BigInt(create.lamports), 50_000_000n + BigInt(rent));
  assert.equal(BigInt(create.space), 165n);
  assert(create.programId.equals(TOKEN_PROGRAM_ID));
  const expected = await PublicKey.createWithSeed(payer, fixture.seed, TOKEN_PROGRAM_ID);
  assert(create.newAccountPubkey.equals(expected));
  const initialize = transaction.instructions[initIndex(transaction)];
  assert(initialize.keys[0].pubkey.equals(expected));
  assert(initialize.keys[1].pubkey.equals(NATIVE_MINT));
  assert.deepEqual(initialize.data.subarray(1), payer.toBuffer());
  const close = transaction.instructions[closeIndex(transaction)];
  assert(close.keys[0].pubkey.equals(expected));
  assert(close.keys[1].pubkey.equals(payer));
  assert(close.keys[2].pubkey.equals(payer));
});

test('instruction guard rejects a mainnet program even when everything else is unchanged', async () => {
  await rejectsMutation((tx) => { tx.instructions[poolIndex(tx)].programId = new PublicKey('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'); });
});

for (const [label, position] of [
  ['creator', 0], ['config', 1], ['authority', 2], ['pool ID', 3],
  ['first mint', 4], ['second mint', 5], ['LP mint', 6], ['first source account', 7],
  ['second source account', 8], ['LP recipient', 9], ['first pool vault', 10],
  ['second pool vault', 11], ['fee recipient', 12], ['observation', 13],
  ['LP token program', 14], ['first token program', 15], ['second token program', 16],
]) {
  test(`instruction guard rejects substituted ${label}`, async () => {
    await rejectsMutation((tx) => { tx.instructions[poolIndex(tx)].keys[position].pubkey = other; });
  });
}

for (const [label, offset] of [['first deposit', 8], ['second deposit', 16], ['opening time', 24]]) {
  test(`instruction guard rejects a changed ${label}`, async () => {
    await rejectsMutation((tx) => {
      const data = tx.instructions[poolIndex(tx)].data;
      data.writeBigUInt64LE(data.readBigUInt64LE(offset) + 1n, offset);
    });
  });
}

test('instruction guard rejects an alternate pool initialization discriminator', async () => {
  await rejectsMutation((tx) => { tx.instructions[poolIndex(tx)].data[0] ^= 1; });
});

test('instruction guard rejects a larger native SOL account funding', async () => {
  await rejectsMutation((tx) => {
    const index = wrapIndex(tx);
    const decoded = SystemInstruction.decodeCreateWithSeed(tx.instructions[index]);
    tx.instructions[index] = SystemProgram.createAccountWithSeed({ ...decoded, lamports: decoded.lamports + 1 });
  });
});

test('instruction guard rejects wrapping under someone else\'s authority', async () => {
  await rejectsMutation((tx) => {
    const index = initIndex(tx);
    const account = tx.instructions[index].keys[0].pubkey;
    tx.instructions[index] = createInitializeAccount3Instruction(account, NATIVE_MINT, other, TOKEN_PROGRAM_ID);
  });
});

test('instruction guard rejects redirecting rent refunds', async () => {
  await rejectsMutation((tx) => {
    const index = closeIndex(tx);
    const account = tx.instructions[index].keys[0].pubkey;
    tx.instructions[index] = createCloseAccountInstruction(account, other, payer, [], TOKEN_PROGRAM_ID);
  });
});

test('instruction guard rejects an arbitrary transfer attached to the pool transaction', async () => {
  await rejectsMutation((tx) => { tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: other, lamports: 1 })); });
});

test('instruction guard rejects an extra token delegate permission', async () => {
  await rejectsMutation((tx) => {
    tx.add(createApproveInstruction(new PublicKey('B7fuENQQd1GEwBtxWv9GDQPoo2WN839PSCEmW4R2oh5W'), other, payer, 1n, [], TOKEN_2022_PROGRAM_ID));
  });
});

test('instruction guard rejects any authority change', async () => {
  await rejectsMutation((tx) => { tx.add(createSetAuthorityInstruction(servoMint, payer, AuthorityType.MintTokens, other, [], TOKEN_2022_PROGRAM_ID)); });
});

test('instruction guard rejects a priority fee or duplicate creation instruction', async () => {
  await rejectsMutation((tx) => { tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 })); });
  await rejectsMutation((tx) => { tx.add(tx.instructions[poolIndex(tx)]); });
});

test('instruction guard rejects a wrong fee payer or a supplied signature', async () => {
  await rejectsMutation((tx) => { tx.feePayer = other; });
  await rejectsMutation((tx) => { tx.signatures = [{ publicKey: payer, signature: Buffer.alloc(64, 1) }]; });
});

test('CPMM config decoder rejects truncated or unrelated account data', () => {
  const validShape = Buffer.alloc(236);
  createHash('sha256').update('account:AmmConfig').digest().copy(validShape, 0, 0, 8);
  validShape[8] = 255;
  validShape.writeBigUInt64LE(2500n, 12);
  validShape.writeBigUInt64LE(150_000_000n, 36);
  assert.doesNotThrow(() => decodeCpmmConfig(validShape));
  assert.throws(() => decodeCpmmConfig(validShape.subarray(0, 43)));
  const wrong = Buffer.from(validShape);
  wrong[0] ^= 1;
  assert.throws(() => decodeCpmmConfig(wrong));
  const disabled = Buffer.from(validShape);
  disabled[9] = 1;
  assert.throws(() => decodeCpmmConfig(disabled));
  const increasedFee = Buffer.from(validShape);
  increasedFee.writeBigUInt64LE(150_000_001n, 36);
  assert.throws(() => decodeCpmmConfig(increasedFee));
});

test('budget accepts its exact ceiling and exact minimum reserve', () => {
  assert.deepEqual(validateBudget({ initialLamports: 400_000_000n, totalDebitLamports: 300_000_000n }), {
    totalDebitLamports: 300_000_000n, remainingLamports: 100_000_000n,
  });
});

test('budget rejects one lamport above the ceiling or below the reserve', () => {
  assert.throws(() => validateBudget({ initialLamports: 500_000_000n, totalDebitLamports: 300_000_001n }));
  assert.throws(() => validateBudget({ initialLamports: 399_999_999n, totalDebitLamports: 300_000_000n }));
});

test('budget keeps the simulated payer debit intact without adding another fee', () => {
  assert.deepEqual(validateBudget({ initialLamports: 494_549_480n, totalDebitLamports: 230_774_560n }), {
    totalDebitLamports: 230_774_560n, remainingLamports: 263_774_920n,
  });
});

test('budget rejects negative and inexact values', () => {
  for (const totalDebitLamports of [-1n, 1.5, '0.05', Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateBudget({ initialLamports: 500_000_000n, totalDebitLamports }));
  }
});

test('closed simulated wrapped SOL permits only absent or empty system-account representations', () => {
  assert.equal(isClosedSimulationAccount(null), true);
  const closed = { lamports: 0, owner: SystemProgram.programId, data: Buffer.alloc(0), executable: false };
  assert.equal(isClosedSimulationAccount(closed), true);
  assert.equal(isClosedSimulationAccount({ ...closed, owner: SystemProgram.programId.toBase58() }), true);
  for (const account of [
    { ...closed, lamports: 1 },
    { ...closed, owner: TOKEN_PROGRAM_ID },
    { ...closed, data: Buffer.alloc(165) },
    { ...closed, executable: true },
    { ...closed, data: null },
  ]) assert.equal(isClosedSimulationAccount(account), false);
});

const tokenState = {
  mint: {
    address: servoMint.toBase58(), ownerProgram: TOKEN_2022_PROGRAM_ID.toBase58(),
    initialized: true, decimals: 6, supplyRaw: '3600000000000',
    mintAuthority: payer.toBase58(), freezeAuthority: null,
    extensions: ['MetadataPointer', 'TokenMetadata'],
    metadata: { mint: servoMint.toBase58(), name: 'Servo (Devnet Test)', symbol: 'SRVOTEST', updateAuthority: payer.toBase58() },
    metadataPointer: { authority: payer.toBase58(), metadataAddress: servoMint.toBase58() },
  },
  source: {
    address: 'B7fuENQQd1GEwBtxWv9GDQPoo2WN839PSCEmW4R2oh5W',
    ownerProgram: TOKEN_2022_PROGRAM_ID.toBase58(), owner: payer.toBase58(),
    mint: servoMint.toBase58(), initialized: true, frozen: false,
    delegate: null, closeAuthority: null, amountRaw: '3599994000000',
  },
};

test('token state accepts the existing unfrozen issuer account and metadata-only mint', () => {
  assert.equal(validateTokenState(tokenState), true);
});

for (const [label, mutate] of [
  ['unrelated source owner', (s) => { s.source.owner = other.toBase58(); }],
  ['different source mint', (s) => { s.source.mint = NATIVE_MINT.toBase58(); }],
  ['delegated source', (s) => { s.source.delegate = other.toBase58(); }],
  ['insufficient tokens', (s) => { s.source.amountRaw = '35999999999'; }],
  ['transfer hook extension', (s) => { s.mint.extensions.push('TransferHook'); }],
  ['changed update authority', (s) => { s.mint.metadata.updateAuthority = other.toBase58(); }],
]) {
  test(`token state rejects ${label}`, () => {
    const changed = structuredClone(tokenState);
    mutate(changed);
    assert.throws(() => validateTokenState(changed));
  });
}

test('read-only CLI rejects sending and custom-network flags before any RPC or output', async () => {
  for (const args of [
    ['create'], ['swap'], ['send'], ['simulate', '--send-devnet'],
    ['simulate', '--mainnet'], ['status', '--url=https://example.com'],
  ]) await assert.rejects(async () => main(args));
});
