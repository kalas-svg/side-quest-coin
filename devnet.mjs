#!/usr/bin/env node
/** A deliberately limited, local-wallet rehearsal for Servo on Solana devnet. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const TARGET_SUPPLY = 3_600_000_000_000n;
export const TRANSFER_AMOUNT = 6_000_000n;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PRIVATE_ROOT = path.join(ROOT, '.private');
const KEY_DIR = path.join(PRIVATE_ROOT, 'devnet');
const SESSION_PATH = path.join(ROOT, 'devnet-session.json');
const REPORT_PATH = path.join(ROOT, 'devnet-report.json');
const COMMITMENT = 'finalized';
const NAME = 'Servo (Devnet Test)';
const SYMBOL = 'SRVOTEST';
const URI = ''; // Artwork is pending; no hosting or paid service is required.
const MUTATIONS = new Set(['fund', 'create', 'mint', 'transfer']);

export function validateSelectedConfig(config) {
  const token = config?.practiceToken;
  if (token?.network !== 'devnet' || token?.rpcUrl !== DEVNET_RPC) {
    throw new Error('Only the pinned official Solana devnet endpoint is accepted.');
  }
  if (token.displayName !== NAME || token.symbol !== SYMBOL ||
      token.proposedSupply !== '3600000' || token.decimals !== 6 ||
      token.supplyStatus !== 'user-selected-for-practice') {
    throw new Error('The selected practice settings must remain Servo (Devnet Test), SRVOTEST, 3,600,000.000000 units.');
  }
  if (config.brand?.name !== 'Side Quest Coin' || config.brand?.tokenName !== 'Servo' ||
      config.brand?.symbol !== 'SRVO') {
    throw new Error('The project and selected practice brand settings have changed.');
  }
  const extensions = token.extensions;
  if (token.program !== 'Token-2022' || !Array.isArray(extensions) || extensions.length !== 2 ||
      new Set(extensions).size !== 2 || !extensions.includes('MetadataPointer') ||
      !extensions.includes('TokenMetadata') || token.transferFees !== false ||
      token.freezeAuthority !== null || token.financialValue !== 'none') {
    throw new Error('Only basic Token-2022 metadata, no transfer fees, and no freeze authority are accepted.');
  }
  for (const flag of ['realMoneySpendingAuthorized', 'mainnetCreationAuthorized', 'financialCommitmentsAuthorized']) {
    if (config.boundaries?.[flag] !== false) {
      throw new Error('Spending, live-token creation, and financial commitments remain unauthorized.');
    }
  }
  return TARGET_SUPPLY;
}

export function displayAmount(amount) {
  const value = BigInt(amount);
  return `${value / 1_000_000n}.${(value % 1_000_000n).toString().padStart(6, '0')}`;
}

export function base58(bytes) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let number = 0n;
  for (const byte of bytes) number = number * 256n + BigInt(byte);
  let result = '';
  while (number > 0n) {
    result = alphabet[Number(number % 58n)] + result;
    number /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    result = '1' + result;
  }
  return result;
}

const addressLink = (address) => `https://explorer.solana.com/address/${address}?cluster=devnet`;
const transactionLink = (signature) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

async function exists(filename) {
  try { await fs.lstat(filename); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function regularFile(filename, privateFile = false) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Expected a regular local file: ${path.basename(filename)}.`);
  if (privateFile && (stat.mode & 0o077) !== 0) throw new Error('Practice key file permissions must be 600.');
}

async function privateDirectory(directory, create = false) {
  if (create) {
    try { await fs.mkdir(directory, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The practice key directory must be a real local directory.');
  if ((stat.mode & 0o077) !== 0) throw new Error('Practice key directory permissions must be 700.');
}

async function writePublic(filename, value, exclusive = false) {
  if (exclusive) {
    const handle = await fs.open(filename, 'wx', 0o644);
    try { await handle.writeFile(json(value)); await handle.sync(); }
    finally { await handle.close(); }
    return;
  }
  if (await exists(filename)) await regularFile(filename);
  const temporary = `${filename}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o644);
  try { await handle.writeFile(json(value)); await handle.sync(); }
  finally { await handle.close(); }
  try { await fs.rename(temporary, filename); }
  catch (error) { await fs.unlink(temporary).catch(() => {}); throw error; }
}

async function withMutationLock(action) {
  await privateDirectory(PRIVATE_ROOT, true);
  const lock = path.join(PRIVATE_ROOT, 'devnet.lock');
  let handle;
  try { handle = await fs.open(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another practice command may be running. Review .private/devnet.lock before removing a stale lock.');
    throw error;
  }
  try {
    await handle.writeFile(json({ pid: process.pid, startedAt: new Date().toISOString() }));
    return await action();
  } finally {
    await handle.close();
    await fs.unlink(lock);
  }
}

function help() {
  console.log(`Servo practice token — Solana devnet only, no real-money spending

Usage: node devnet.mjs <command> [--send-devnet]

  prepare   Create separate local practice wallets and a mint key (no network).
  status    Read public devnet state without opening key files.
  fund      Request one free test-SOL airdrop for this session.
  create    Create the Token-2022 mint and basic name/symbol metadata atomically.
  mint      Issue the selected 3,600,000.000000 practice units, at most once.
  transfer  Send exactly 6.000000 practice units to the second wallet, at most once.
  verify    Save a public report of the completed practice exercise.

fund/create/mint/transfer require the explicit --send-devnet flag.
There are no mainnet, custom-network, paid-funding, or authority-revocation options.
Private keys stay in .private/devnet; public records contain addresses only.
Do not publish or share the .private directory. Devnet assets have no financial value.`);
}

async function run(command) {
  const config = JSON.parse(await fs.readFile(path.join(ROOT, 'practice-config.json'), 'utf8'));
  validateSelectedConfig(config);
  const web3 = await import('@solana/web3.js');
  const token = await import('@solana/spl-token');
  const metadata = await import('@solana/spl-token-metadata');
  const { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = web3;
  const PROGRAM = token.TOKEN_2022_PROGRAM_ID;

  async function loadSession() {
    await regularFile(SESSION_PATH);
    const session = JSON.parse(await fs.readFile(SESSION_PATH, 'utf8'));
    if (session.version !== 1 || session.network !== 'devnet' || session.rpcUrl !== DEVNET_RPC ||
        session.expectedGenesisHash !== DEVNET_GENESIS || session.token?.name !== NAME ||
        session.token?.symbol !== SYMBOL || session.token?.targetSupplyRaw !== TARGET_SUPPLY.toString() ||
        session.token?.decimals !== 6 || !Array.isArray(session.transactions)) {
      throw new Error('The public session does not match the reviewed devnet practice settings.');
    }
    const addresses = ['payer', 'recipient', 'mint'].map((role) => new PublicKey(session.addresses[role]));
    if (new Set(addresses.map(String)).size !== 3) throw new Error('Practice wallet and mint addresses must be distinct.');
    for (const [role, owner] of [['issuer', addresses[0]], ['recipient', addresses[1]]]) {
      const expected = token.getAssociatedTokenAddressSync(addresses[2], owner, false, PROGRAM).toBase58();
      if (session.tokenAccounts?.[role] !== expected) throw new Error('The session token accounts do not match the practice wallets.');
    }
    return session;
  }

  async function readKey(role, session) {
    await privateDirectory(PRIVATE_ROOT);
    await privateDirectory(KEY_DIR);
    const filename = path.join(KEY_DIR, `${role}.json`);
    await regularFile(filename, true);
    let key;
    try {
      const bytes = JSON.parse(await fs.readFile(filename, 'utf8'));
      if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) throw new Error();
      key = Keypair.fromSecretKey(Uint8Array.from(bytes));
    } catch { throw new Error(`The local practice ${role} key is invalid; no key contents will be printed.`); }
    if (key.publicKey.toBase58() !== session.addresses[role]) throw new Error(`The practice ${role} key does not match the public session.`);
    return key;
  }

  if (command === 'prepare') {
    if (await exists(SESSION_PATH)) {
      const existing = await loadSession();
      for (const role of ['payer', 'recipient', 'mint']) await readKey(role, existing);
      console.log('Existing practice session retained. No keys were replaced.');
      return;
    }
    if (await exists(KEY_DIR)) throw new Error('A practice key directory already exists without a session. Review it before preparing again; no keys will be replaced.');
    await privateDirectory(KEY_DIR, true);
    const keys = {};
    for (const role of ['payer', 'recipient', 'mint']) {
      const key = Keypair.generate();
      const handle = await fs.open(path.join(KEY_DIR, `${role}.json`), 'wx', 0o600);
      try { await handle.writeFile(json(Array.from(key.secretKey))); await handle.sync(); }
      finally { await handle.close(); }
      keys[role] = key;
    }
    const addresses = Object.fromEntries(Object.entries(keys).map(([role, key]) => [role, key.publicKey.toBase58()]));
    const tokenAccounts = Object.fromEntries([['issuer', keys.payer], ['recipient', keys.recipient]].map(([role, owner]) =>
      [role, token.getAssociatedTokenAddressSync(keys.mint.publicKey, owner.publicKey, false, PROGRAM).toBase58()]));
    await writePublic(SESSION_PATH, {
      version: 1, network: 'devnet', rpcUrl: DEVNET_RPC, expectedGenesisHash: DEVNET_GENESIS,
      createdAt: new Date().toISOString(), addresses, tokenAccounts,
      token: { name: NAME, symbol: SYMBOL, decimals: 6, targetSupplyRaw: TARGET_SUPPLY.toString(), uri: URI },
      transactions: [],
    }, true);
    console.log('Created separate local practice keys and public devnet-session.json. No network request was made.');
    console.log('Practice payer:', addresses.payer);
    console.log('Practice mint:', addresses.mint);
    return;
  }

  const session = await loadSession();
  const connection = new Connection(DEVNET_RPC, { commitment: COMMITMENT, disableRetryOnRateLimit: true, confirmTransactionInitialTimeout: 45_000 });
  const genesis = await connection.getGenesisHash();
  if (genesis !== DEVNET_GENESIS) throw new Error('The endpoint did not return the expected full devnet genesis hash. Stopped before wallet access or submission.');
  const payerAddress = new PublicKey(session.addresses.payer);
  const recipientAddress = new PublicKey(session.addresses.recipient);
  const mintAddress = new PublicKey(session.addresses.mint);
  const issuerAccount = new PublicKey(session.tokenAccounts.issuer);
  const recipientAccount = new PublicKey(session.tokenAccounts.recipient);
  const saveSession = () => writePublic(SESSION_PATH, session);

  async function readState() {
    const confirmedSlots = session.transactions.filter((item) => item.status === 'confirmed' && Number.isSafeInteger(item.confirmedSlot)).map((item) => item.confirmedSlot);
    const minContextSlot = confirmedSlots.length ? Math.max(...confirmedSlots) : undefined;
    const result = await connection.getMultipleAccountsInfoAndContext([mintAddress, issuerAccount, recipientAccount], { commitment: COMMITMENT, minContextSlot });
    const [mintInfo, issuerInfo, recipientInfo] = result.value;
    const mint = mintInfo ? token.unpackMint(mintAddress, mintInfo, PROGRAM) : null;
    function balance(info, accountAddress, owner) {
      if (!info) return 0n;
      const account = token.unpackAccount(accountAddress, info, PROGRAM);
      if (!account.mint.equals(mintAddress) || !account.owner.equals(owner) || account.isFrozen || account.delegate !== null || account.closeAuthority !== null) {
        throw new Error('A practice token account has an unexpected mint, owner, delegate, freeze, or close authority.');
      }
      return account.amount;
    }
    const issuer = balance(issuerInfo, issuerAccount, payerAddress);
    const recipient = balance(recipientInfo, recipientAccount, recipientAddress);
    let tokenMetadata = null;
    let pointer = null;
    let extensions = [];
    if (mint) {
      extensions = token.getExtensionTypes(mint.tlvData);
      const expected = [token.ExtensionType.MetadataPointer, token.ExtensionType.TokenMetadata];
      if (!mint.isInitialized || mint.decimals !== 6 || !mint.mintAuthority?.equals(payerAddress) || mint.freezeAuthority !== null ||
          extensions.length !== expected.length || !expected.every((extension) => extensions.includes(extension))) {
        throw new Error('Mint settings or extension list differ from the reviewed practice token.');
      }
      pointer = token.getMetadataPointerState(mint);
      const bytes = token.getExtensionData(token.ExtensionType.TokenMetadata, mint.tlvData);
      if (bytes) tokenMetadata = metadata.unpack(bytes);
      if (!pointer?.authority?.equals(payerAddress) || !pointer.metadataAddress?.equals(mintAddress) ||
          !tokenMetadata?.mint?.equals(mintAddress) || !tokenMetadata.updateAuthority?.equals(payerAddress) ||
          tokenMetadata.name !== NAME || tokenMetadata.symbol !== SYMBOL || tokenMetadata.uri !== URI ||
          tokenMetadata.additionalMetadata.length !== 0) {
        throw new Error('The on-chain name, symbol, metadata pointer, or retained update authority differs from the reviewed settings.');
      }
    } else if (issuerInfo || recipientInfo) {
      throw new Error('Token accounts exist without the expected practice mint.');
    }
    return { slot: result.context.slot, mint, issuer, recipient, tokenMetadata, pointer, extensions };
  }

  async function settlePrevious(operation) {
    for (const attempt of session.transactions.filter((item) => item.operation === operation && ['signed', 'submitted', 'uncertain'].includes(item.status))) {
      const result = await connection.getSignatureStatuses([attempt.signature], { searchTransactionHistory: true });
      const status = result.value[0];
      if (status?.err) attempt.status = 'failed';
      else if (status?.confirmationStatus === 'finalized') {
        attempt.status = 'confirmed';
        attempt.confirmedSlot = status.slot;
      }
      else if (status) throw new Error(`A previous ${operation} transaction is still pending. Run status or verify later before retrying.`);
      else if (Number.isInteger(attempt.lastValidBlockHeight) && await connection.getBlockHeight(COMMITMENT) > attempt.lastValidBlockHeight) attempt.status = 'expired';
      else throw new Error(`A previous ${operation} transaction is unresolved. Run status or verify later; no duplicate will be submitted.`);
      attempt.checkedAt = new Date().toISOString();
      await saveSession();
    }
  }

  async function waitForSignature(signature, lastValidBlockHeight) {
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      const result = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const status = result.value[0];
      if (status?.err) throw new Error(`The devnet transaction failed: ${JSON.stringify(status.err)}.`);
      if (status?.confirmationStatus === 'finalized') return status.slot;
      if (lastValidBlockHeight !== undefined && await connection.getBlockHeight(COMMITMENT) > lastValidBlockHeight) {
        throw new Error('The devnet transaction validity window has ended; retrying will first reconcile on-chain state.');
      }
      await delay(1500);
    }
    throw new Error('Devnet confirmation is still unresolved. The signature is saved; use status before retrying.');
  }

  async function send(operation, instructions, extraSigners = []) {
    // Recheck both local settings and the actual chain immediately before signing.
    validateSelectedConfig(JSON.parse(await fs.readFile(path.join(ROOT, 'practice-config.json'), 'utf8')));
    if (await connection.getGenesisHash() !== DEVNET_GENESIS) throw new Error('Devnet identity changed; transaction stopped.');
    const payer = await readKey('payer', session);
    const latest = await connection.getLatestBlockhash(COMMITMENT);
    const transaction = new Transaction({ feePayer: payer.publicKey, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(...instructions);
    transaction.sign(payer, ...extraSigners);
    const attempt = {
      operation, signature: base58(transaction.signature), status: 'signed',
      blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight,
      confirmationCommitment: COMMITMENT,
      recordedAt: new Date().toISOString(),
    };
    // The signed transaction's public signature is durable before the network call.
    session.transactions.push(attempt);
    await saveSession();
    try {
      const signature = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: false, preflightCommitment: COMMITMENT, maxRetries: 0 });
      if (signature !== attempt.signature) throw new Error('The RPC returned an unexpected transaction signature.');
      attempt.status = 'submitted';
      await saveSession();
      console.log(`${operation} transaction:`, transactionLink(signature));
      attempt.confirmedSlot = await waitForSignature(signature, latest.lastValidBlockHeight);
      attempt.status = 'confirmed';
      attempt.confirmedAt = new Date().toISOString();
      await saveSession();
    } catch (error) {
      attempt.status = 'uncertain';
      await saveSession();
      throw new Error(`${error.message} The saved signature must be reconciled before another submission.`);
    }
  }

  function publicState(state, payerLamports) {
    return {
      network: 'devnet', rpcUrl: DEVNET_RPC, genesisHash: genesis, commitment: COMMITMENT,
      checkedAt: new Date().toISOString(), slot: state.slot,
      financialValue: 'none', tokenCreated: state.mint !== null,
      name: NAME, symbol: SYMBOL, decimals: 6,
      targetSupplyRaw: TARGET_SUPPLY.toString(), targetSupplyDisplay: displayAmount(TARGET_SUPPLY),
      addresses: session.addresses, tokenAccounts: session.tokenAccounts,
      payerLamports: payerLamports.toString(),
      supplyRaw: state.mint?.supply.toString() ?? '0',
      supplyDisplay: displayAmount(state.mint?.supply ?? 0n),
      issuerBalanceRaw: state.issuer.toString(), issuerBalanceDisplay: displayAmount(state.issuer),
      recipientBalanceRaw: state.recipient.toString(), recipientBalanceDisplay: displayAmount(state.recipient),
      mintAuthority: state.mint?.mintAuthority?.toBase58() ?? null,
      freezeAuthority: state.mint?.freezeAuthority?.toBase58() ?? null,
      metadataUpdateAuthority: state.tokenMetadata?.updateAuthority?.toBase58() ?? null,
      metadataPointerAuthority: state.pointer?.authority?.toBase58() ?? null,
      metadataAddress: state.pointer?.metadataAddress?.toBase58() ?? null,
      metadata: state.tokenMetadata ? { name: state.tokenMetadata.name, symbol: state.tokenMetadata.symbol, uri: state.tokenMetadata.uri, additionalMetadata: state.tokenMetadata.additionalMetadata } : null,
      artworkStatus: 'pending',
      artworkPendingReason: 'No public image or metadata hosting has been selected; the on-chain URI is intentionally empty during this free practice exercise.',
      extensions: state.extensions.map((extension) => token.ExtensionType[extension]),
      transactions: session.transactions.map((attempt) => ({ ...attempt, explorer: transactionLink(attempt.signature) })),
      explorer: {
        mint: addressLink(session.addresses.mint), issuer: addressLink(session.addresses.payer),
        recipient: addressLink(session.addresses.recipient),
        issuerTokenAccount: addressLink(session.tokenAccounts.issuer), recipientTokenAccount: addressLink(session.tokenAccounts.recipient),
      },
    };
  }

  if (command === 'status' || command === 'verify') {
    const state = await readState();
    const payerLamports = await connection.getBalance(payerAddress, COMMITMENT);
    const report = publicState(state, payerLamports);
    report.exerciseComplete = Boolean(state.mint && state.mint.supply === TARGET_SUPPLY &&
      state.issuer === TARGET_SUPPLY - TRANSFER_AMOUNT && state.recipient === TRANSFER_AMOUNT);
    if (command === 'verify') {
      await writePublic(REPORT_PATH, report);
      if (!report.exerciseComplete) throw new Error('Practice exercise is incomplete. Current public state was saved to devnet-report.json.');
      console.log('Verified the exact supply, six-token transfer, retained authorities, metadata, and devnet identity.');
      console.log('Public report:', REPORT_PATH);
    } else console.log(json(report));
    return;
  }

  if (command === 'fund') {
    if (await connection.getBalance(payerAddress, COMMITMENT) > 0) {
      console.log('The practice payer already has test SOL; no airdrop requested.');
      return;
    }
    if (session.fundingAttempt) throw new Error('A free faucet request was already attempted for this session. Review its result or wait; no paid fallback or repeat request will run.');
    const airdropLamports = LAMPORTS_PER_SOL / 10;
    session.fundingAttempt = { amountLamports: airdropLamports.toString(), status: 'requested', requestedAt: new Date().toISOString() };
    await saveSession();
    try {
      const signature = await connection.requestAirdrop(payerAddress, airdropLamports);
      session.fundingAttempt.signature = signature;
      session.fundingAttempt.status = 'submitted';
      session.transactions.push({ operation: 'fund', signature, status: 'submitted', recordedAt: new Date().toISOString() });
      await saveSession();
      console.log('Free devnet funding transaction:', transactionLink(signature));
      session.transactions.at(-1).confirmedSlot = await waitForSignature(signature);
      session.fundingAttempt.status = 'confirmed';
      session.transactions.at(-1).status = 'confirmed';
      await saveSession();
      console.log('Free test SOL confirmed. It has no financial value.');
    } catch {
      session.fundingAttempt.status = 'unavailable-or-unresolved';
      await saveSession();
      throw new Error('The free devnet faucet is unavailable or has not confirmed. Any returned signature is saved. Wait and review status; no paid funding or automatic repeat was attempted.');
    }
    return;
  }

  await settlePrevious(command);
  const state = await readState();
  if (command === 'create') {
    if (state.mint) { console.log('The matching practice mint already exists; no creation transaction sent.'); return; }
    if (session.transactions.some((item) => item.operation === 'create' && item.status === 'confirmed')) throw new Error('Creation was already confirmed but the mint is absent from this read. Wait and inspect status; no replacement transaction will be sent.');
    const mintKey = await readKey('mint', session);
    const value = { mint: mintAddress, updateAuthority: payerAddress, name: NAME, symbol: SYMBOL, uri: URI, additionalMetadata: [] };
    const mintLength = token.getMintLen([token.ExtensionType.MetadataPointer]);
    const fundedLength = mintLength + token.TYPE_SIZE + token.LENGTH_SIZE + metadata.pack(value).length;
    const lamports = await connection.getMinimumBalanceForRentExemption(fundedLength, COMMITMENT);
    await send('create', [
      SystemProgram.createAccount({ fromPubkey: payerAddress, newAccountPubkey: mintAddress, space: mintLength, lamports, programId: PROGRAM }),
      token.createInitializeMetadataPointerInstruction(mintAddress, payerAddress, mintAddress, PROGRAM),
      token.createInitializeMintInstruction(mintAddress, 6, payerAddress, null, PROGRAM),
      metadata.createInitializeInstruction({ programId: PROGRAM, metadata: mintAddress, updateAuthority: payerAddress, mint: mintAddress, mintAuthority: payerAddress, name: NAME, symbol: SYMBOL, uri: URI }),
    ], [mintKey]);
    await readState();
    console.log('Created the practice mint and editable basic metadata atomically.');
  } else if (command === 'mint') {
    if (!state.mint) throw new Error('Create the practice mint first.');
    if (state.mint.supply === TARGET_SUPPLY) { console.log('The exact selected practice supply already exists; no new issuance sent.'); return; }
    if (session.transactions.some((item) => item.operation === 'mint' && item.status === 'confirmed')) throw new Error('Issuance was already confirmed but this read differs. Wait and inspect status; no second issuance will be sent.');
    if (state.mint.supply !== 0n || state.issuer !== 0n || state.recipient !== 0n) throw new Error('Unexpected nonzero supply or balances. Stopped without additional issuance.');
    await send('mint', [
      token.createAssociatedTokenAccountIdempotentInstruction(payerAddress, issuerAccount, payerAddress, mintAddress, PROGRAM),
      token.createMintToCheckedInstruction(mintAddress, issuerAccount, payerAddress, TARGET_SUPPLY, 6, [], PROGRAM),
    ]);
    const minted = await readState();
    if (minted.mint.supply !== TARGET_SUPPLY || minted.issuer !== TARGET_SUPPLY || minted.recipient !== 0n) throw new Error('Issuance was submitted but the confirmed balances differ. Review status before continuing.');
    console.log('Issued exactly 3,600,000.000000 SRVOTEST. The practice mint authority is retained.');
  } else if (command === 'transfer') {
    if (!state.mint || state.mint.supply !== TARGET_SUPPLY || state.issuer + state.recipient !== TARGET_SUPPLY) throw new Error('The exact supply and combined practice balances must match before transfer.');
    if (state.recipient === TRANSFER_AMOUNT && state.issuer === TARGET_SUPPLY - TRANSFER_AMOUNT) { console.log('The six-token practice transfer is already complete; no duplicate sent.'); return; }
    if (session.transactions.some((item) => item.operation === 'transfer' && item.status === 'confirmed')) throw new Error('The transfer was already confirmed but this read differs. Wait and inspect status; no second transfer will be sent.');
    if (state.recipient !== 0n || state.issuer !== TARGET_SUPPLY) throw new Error('Unexpected recipient or issuer balance. Stopped without another transfer.');
    await send('transfer', [
      token.createAssociatedTokenAccountIdempotentInstruction(payerAddress, recipientAccount, recipientAddress, mintAddress, PROGRAM),
      token.createTransferCheckedInstruction(issuerAccount, mintAddress, recipientAccount, payerAddress, TRANSFER_AMOUNT, 6, [], PROGRAM),
    ]);
    const transferred = await readState();
    if (transferred.recipient !== TRANSFER_AMOUNT || transferred.issuer !== TARGET_SUPPLY - TRANSFER_AMOUNT || transferred.mint.supply !== TARGET_SUPPLY) throw new Error('The transfer was submitted but confirmed balances differ. Review status before continuing.');
    console.log('Transferred exactly 6.000000 SRVOTEST to the second practice wallet.');
  }
}

export async function main(args = process.argv.slice(2)) {
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) { help(); return; }
  const [command, ...flags] = args;
  if (!['prepare', 'status', 'fund', 'create', 'mint', 'transfer', 'verify'].includes(command) ||
      flags.some((flag) => flag !== '--send-devnet') || flags.length > 1) {
    throw new Error('Unknown command or option. Use --help; custom networks are not supported.');
  }
  if (MUTATIONS.has(command) && !flags.includes('--send-devnet')) {
    throw new Error('This command sends a devnet-only transaction and requires --send-devnet.');
  }
  if (command === 'prepare' || MUTATIONS.has(command)) await withMutationLock(() => run(command));
  else await run(command);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error('Practice stopped:', error.message); process.exitCode = 1; });
}
