import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  DEVNET_RPC, DEVNET_GENESIS, TARGET_SUPPLY, TRANSFER_AMOUNT,
  validateSelectedConfig, displayAmount, base58, main,
} from '../devnet.mjs';

const config = JSON.parse(await fs.readFile(new URL('../practice-config.json', import.meta.url), 'utf8'));

test('selected settings preserve the exact supply and integer token arithmetic', () => {
  assert.equal(validateSelectedConfig(config), 3_600_000_000_000n);
  assert.equal(TARGET_SUPPLY, 3_600_000_000_000n);
  assert.equal(TRANSFER_AMOUNT, 6_000_000n);
  assert.equal(displayAmount(TARGET_SUPPLY), '3600000.000000');
  assert.equal(displayAmount(TARGET_SUPPLY - TRANSFER_AMOUNT), '3599994.000000');
  assert.equal(displayAmount(TRANSFER_AMOUNT), '6.000000');
  assert.equal(displayAmount(1n), '0.000001');
  assert.equal(displayAmount(0n), '0.000000');
});

test('network identity pins the official devnet and full genesis hash', () => {
  assert.equal(DEVNET_RPC, 'https://api.devnet.solana.com');
  assert.equal(DEVNET_GENESIS, 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
});

const forbiddenChanges = [
  ['mainnet', (c) => { c.practiceToken.network = 'mainnet-beta'; }],
  ['custom endpoint', (c) => { c.practiceToken.rpcUrl = 'https://example.com'; }],
  ['changed supply', (c) => { c.practiceToken.proposedSupply = '3600001'; }],
  ['number supply', (c) => { c.practiceToken.proposedSupply = 3600000; }],
  ['changed decimals', (c) => { c.practiceToken.decimals = 9; }],
  ['noninteger decimals', (c) => { c.practiceToken.decimals = '6'; }],
  ['unapproved supply', (c) => { c.practiceToken.supplyStatus = 'draft'; }],
  ['public symbol', (c) => { c.practiceToken.symbol = 'SRVO'; }],
  ['public name', (c) => { c.practiceToken.displayName = 'Servo'; }],
  ['other token program', (c) => { c.practiceToken.program = 'Token'; }],
  ['fees', (c) => { c.practiceToken.transferFees = true; }],
  ['freeze authority', (c) => { c.practiceToken.freezeAuthority = 'any'; }],
  ['extra extension', (c) => { c.practiceToken.extensions.push('TransferFeeConfig'); }],
  ['missing extension', (c) => { c.practiceToken.extensions.pop(); }],
  ['duplicate extension', (c) => { c.practiceToken.extensions = ['TokenMetadata', 'TokenMetadata']; }],
  ['financial value', (c) => { c.practiceToken.financialValue = 'USD'; }],
  ['different brand', (c) => { c.brand.name = 'Another Coin'; }],
  ...['realMoneySpendingAuthorized', 'mainnetCreationAuthorized', 'financialCommitmentsAuthorized']
    .map((flag) => [flag, (c) => { c.boundaries[flag] = true; }]),
  ['missing boundary', (c) => { delete c.boundaries.mainnetCreationAuthorized; }],
];

for (const [label, mutate] of forbiddenChanges) {
  test(`settings reject ${label}`, () => {
    const changed = structuredClone(config);
    mutate(changed);
    assert.throws(() => validateSelectedConfig(changed));
  });
}

test('base58 signatures preserve leading zero bytes and standard reference vectors', () => {
  assert.equal(base58(Uint8Array.of(0)), '1');
  assert.equal(base58(Uint8Array.of(0, 0, 1)), '112');
  assert.equal(base58(Buffer.from('Hello World')), 'JxF12TrwUP45BMd');
  assert.equal(base58(new Uint8Array(32)), '11111111111111111111111111111111');
});

test('sending commands require an explicit devnet flag before reading or creating files', async () => {
  for (const command of ['fund', 'create', 'mint', 'transfer']) {
    await assert.rejects(main([command]), /requires --send-devnet/);
  }
});

test('unreviewed commands and endpoint options fail before any operation', async () => {
  for (const args of [
    ['deploy'], ['create', '--mainnet'], ['create', '--url=https://example.com'],
    ['mint', '--send-devnet', '--send-devnet'], ['status', '--wallet=other.json'],
  ]) {
    await assert.rejects(main(args), /Unknown command or option/);
  }
});
