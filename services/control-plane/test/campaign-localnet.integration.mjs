import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { ACCOUNT_SIZE, createMint, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import {
  assertFinalizedTransfer, buildTransfer, createCampaignFundingTransaction, DEVNET, readKeypair, signTransfer,
} from '../../settlement/chain.mjs';
import { createCampaignSettlementWorker } from '../src/campaign-escrow.mjs';
import { apk, enroll, heartbeat, leaseProof, review, startTestPilot } from '../test-support/pilot-fixtures.mjs';

const localRpc = 'http://127.0.0.1:8899';
const origin = 'http://127.0.0.1:18765';
const final = { commitment: 'finalized', preflightCommitment: 'confirmed' };
const genesisPin = process.env.AGUS_TEST_LOCAL_GENESIS;
const devnetDirectory = process.env.AGUS_TEST_CAMPAIGN_DEVNET_IDENTITIES;
const amountAtoms = '1700000';

async function fundSol(connection, wallet) {
  const lifetime = await connection.getLatestBlockhash('confirmed');
  const signature = await connection.requestAirdrop(wallet.publicKey, 500_000_000);
  assert.equal((await connection.confirmTransaction({ signature, ...lifetime }, 'finalized')).value.err, null);
}

async function existingWallet(directory, role) {
  const file = join(directory, role + '.json');
  const info = await lstat(file);
  assert(info.isFile() && (process.platform === 'win32' || !(info.mode & 0o077)), 'Use an owner-only wallet file');
  const signer = await readKeypair(file);
  const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(file, 'utf8'))));
  assert.equal(signer.address, wallet.publicKey.toBase58());
  return wallet;
}

async function verifyFinalized(connection, signature, expected, network) {
  const { value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  assert.equal(status?.confirmationStatus, 'finalized');
  assert.equal(status.err, null);
  const response = await fetch(connection.rpcEndpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction',
      params: [signature, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }] }),
  });
  assert(response.ok, 'Independent finalized RPC read failed');
  const { result: transaction } = await response.json();
  assert.equal(transaction?.slot, status.slot);
  return assertFinalizedTransfer(transaction, signature, expected, network);
}

async function waitForFinalizedFunding(connection, signature) {
  for (let retry = 0; retry < 60; retry++) {
    const { value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    if (status) assert.equal(status.err, null, 'Funding transaction failed');
    if (status?.confirmationStatus === 'finalized') return;
    await delay(1_000);
  }
  assert.fail('Funding finality unresolved. Reconcile the recorded signature before proceeding.');
}

test('funded campaign with Postgres settles full and partial entitlements and refunds the remainder', {
  timeout: devnetDirectory ? 300_000 : 180_000,
  skip: !genesisPin && !devnetDirectory && 'set a pinned Localnet genesis or opt into the disposable Devnet acceptance',
}, async t => {
  const databaseUrl = process.env.AGUS_TEST_PRODUCT_DATABASE_URL;
  assert(URL.parse(databaseUrl ?? '')?.hostname === '127.0.0.1', 'Use disposable loopback Postgres');
  const devnet = Boolean(devnetDirectory);
  assert(!(devnet && genesisPin), 'Select a single chain');
  const journal = devnet ? join(devnetDirectory, 'campaign-acceptance.json') : null;
  if (devnet) {
    assert.equal(process.env.AGUS_TEST_CAMPAIGN_DEVNET_BROADCAST, '1', 'Explicitly authorize disposable Devnet funding');
    const info = await lstat(devnetDirectory);
    assert(info.isDirectory() && (process.platform === 'win32' || !(info.mode & 0o077)), 'Use an owner-only identity directory');
    await assert.rejects(lstat(journal), { code: 'ENOENT' }, 'Reconcile the existing campaign acceptance journal before creating a new campaign');
  }
  const rpc = devnet ? DEVNET.rpc : localRpc;
  const connection = new Connection(rpc, 'finalized');
  const genesis = await connection.getGenesisHash();
  assert.equal(genesis, devnet ? DEVNET.genesis : genesisPin, 'Unexpected Solana genesis');
  const directory = await mkdtemp(join(tmpdir(), 'agus-campaign-escrow-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const [cashier, funder, humanWallet] = devnet ? await Promise.all(
    ['settlement-operator', 'campaign-funder', 'contributor-payout'].map(role => existingWallet(devnetDirectory, role)),
  ) : Array.from({ length: 3 }, () => Keypair.generate());
  const automatedWallet = devnet ? humanWallet : Keypair.generate();
  const replacement = Keypair.generate();
  assert.equal(new Set([cashier, funder, humanWallet].map(wallet => wallet.publicKey.toBase58())).size, 3);
  let mint, deposit;
  const keyFile = join(devnet ? devnetDirectory : directory, devnet ? 'settlement-operator.json' : 'operator.json');
  const funderFile = join(devnet ? devnetDirectory : directory, devnet ? 'campaign-funder.json' : 'funder.json');
  if (devnet) {
    const tokenAccountRent = await connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE, 'finalized');
    const feeReserve = 50_000;
    assert((await connection.getBalance(funder.publicKey, 'finalized')) >= feeReserve, 'Fund the campaign funder with Devnet SOL');
    assert((await connection.getBalance(cashier.publicKey, 'finalized')) >= tokenAccountRent + feeReserve,
      'Fund the campaign operator with Devnet SOL for fees and a recipient token account');
    mint = new PublicKey(DEVNET.mint);
    deposit = getAssociatedTokenAddressSync(mint, cashier.publicKey);
    const source = getAssociatedTokenAddressSync(mint, funder.publicKey);
    assert(BigInt((await connection.getTokenAccountBalance(source, 'finalized')).value.amount) >= BigInt(amountAtoms), 'Fund the source with Devnet test USDC');
    assert.equal((await connection.getTokenAccountBalance(deposit, 'finalized')).value.amount, '0', 'Use an empty disposable operator token account');
  } else {
    await Promise.all([fundSol(connection, cashier), fundSol(connection, funder)]);
    mint = await createMint(connection, cashier, cashier.publicKey, null, 6, undefined, final);
    deposit = (await getOrCreateAssociatedTokenAccount(connection, cashier, mint, cashier.publicKey, false, 'finalized', final)).address;
    const source = await getOrCreateAssociatedTokenAccount(connection, funder, mint, funder.publicKey, false, 'finalized', final);
    await mintTo(connection, cashier, mint, source.address, cashier, 4_000_000n, [], final);
    await writeFile(keyFile, JSON.stringify([...cashier.secretKey]), { mode: 0o600, flag: 'wx' });
    await writeFile(funderFile, JSON.stringify([...funder.secretKey]), { mode: 0o600, flag: 'wx' });
  }
  const pilot = await startTestPilot(t, { databaseUrl, env: {
    AGUS_PUBLIC_ORIGIN: origin, AGUS_CAMPAIGN_SETTLEMENT_CLUSTER: devnet ? 'devnet' : 'localnet',
    AGUS_ENABLE_CAMPAIGN_DEVNET: devnet ? '1' : '0', AGUS_CAMPAIGN_SETTLEMENT_GENESIS: String(genesis),
    AGUS_CAMPAIGN_SETTLEMENT_MINT: String(mint), AGUS_CAMPAIGN_SETTLEMENT_RPC_URL: rpc,
    AGUS_CAMPAIGN_SETTLEMENT_KEYPAIR_FILE: keyFile,
  } });
  const [buyer, human, automation, judge, outsider] = await Promise.all(
    ['buyer', 'human', 'automation', 'judge', 'outsider'].map(label => pilot.register(label)));
  pilot.config.pilot.reviewerIds.add(judge.user.id);
  const as = (who, method, path, body, status) => pilot.request(method, path, { credential: who.token, body, status });
  const verifyWallet = async (who, wallet) => {
    const route = '/me/payout-wallet';
    const { challenge } = await as(who, 'POST', route + '/challenge', { wallet: String(wallet.publicKey) });
    const privateKey = createPrivateKey({ format: 'der', type: 'pkcs8', key: Buffer.concat([
      Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(wallet.secretKey.subarray(0, 32)),
    ]) });
    await as(who, 'POST', route + '/verify', {
      challengeId: challenge.id, signature: sign(null, Buffer.from(challenge.message), privateKey).toString('base64'),
    });
  };
  await Promise.all([verifyWallet(buyer, funder), verifyWallet(human, humanWallet), verifyWallet(automation, automatedWallet)]);
  await as(human, 'POST', '/me/qualifications/duplicate-onboarding-v1/submissions', {
    sequence: ['continue', 'review', 'continue'], expectedCode: 'single_continue', actualCode: 'multiple_continue',
    evidenceNote: 'One expected onboarding action, two observed.', walletAnswer: 'skip',
  });
  const { project } = await as(buyer, 'POST', '/projects', { name: 'Escrow test' }, 201);
  const { build } = await as(buyer, 'POST', '/builds', { projectId: project.id, name: 'Fixture', packageName: review.packageName,
    sha256: review.sha256, apkBase64: apk.toString('base64') }, 201);
  const task = { buildId: build.id, instructions: 'Exercise the pinned build.', count: 1 };
  const tasks = [
    { ...task, title: 'Confirmed automation', kind: 'automated_test', runtimeClass: 'phone_cooperative', compensation: { amountAtoms: '700000' } },
    { ...task, title: 'Interrupted human work', kind: 'human_test', runtimeClass: 'phone_human',
      compensation: { amountAtoms: '600000', partialAtoms: '200000' } },
    { ...task, title: 'Unused slot', kind: 'human_test', runtimeClass: 'phone_human', compensation: { amountAtoms: '400000' } },
  ];
  const { campaign } = await as(buyer, 'POST', '/campaigns', { projectId: project.id, title: 'Funded pilot', objective: 'Prove scoped escrow',
    visibility: 'invited', contributorIds: [human.user.id, automation.user.id], deadlineAt: pilot.clock.now + 60 * 60_000, tasks });
  const path = '/campaigns/' + campaign.id;
  const after = { expectedRevision: 1 };
  await as(buyer, 'POST', path + '/launch', after, 409);
  await as(outsider, 'POST', path + '/funding/quote', after, 404);
  const { escrow: { quote } } = await as(buyer, 'POST', path + '/funding/quote', after);
  assert.equal(quote.amountAtoms, amountAtoms);
  const fundingSigner = await readKeypair(funderFile);
  const lifetime = devnet ? null : await connection.getLatestBlockhash('confirmed');
  let funding;
  if (devnet) {
    const { transaction } = await as(buyer, 'POST', path + '/funding/transaction', {});
    const { recentBlockhash } = Transaction.from(Buffer.from(transaction, 'base64'));
    funding = await signTransfer(await createCampaignFundingTransaction(quote,
      { blockhash: recentBlockhash, lastValidBlockHeight: 0n }, fundingSigner));
    await writeFile(journal, JSON.stringify({
      campaignId: campaign.id, quote, fundingSignature: funding.signature, blockhash: recentBlockhash,
    }, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    const { escrow } = await as(buyer, 'POST', path + '/funding/submit', { signedTransaction: funding.signedTransaction });
    assert.equal(escrow.fundingSignature, funding.signature);
    await waitForFinalizedFunding(connection, funding.signature);
  } else {
    funding = await signTransfer(await buildTransfer({ payer: fundingSigner, recipient: quote.deposit, amountAtoms: quote.amountAtoms,
      memo: quote.memo, network: quote.network,
      lifetime: { ...lifetime, lastValidBlockHeight: BigInt(lifetime.lastValidBlockHeight) } }));
    await connection.sendRawTransaction(Buffer.from(funding.signedTransaction, 'base64'), { maxRetries: 0, preflightCommitment: 'confirmed' });
    assert.equal((await connection.confirmTransaction({ ...lifetime, signature: funding.signature }, 'finalized')).value.err, null);
  }
  const fundingProof = await verifyFinalized(connection, funding.signature, {
    payer: String(funder.publicKey), recipient: String(cashier.publicKey), amountAtoms, memo: quote.memo, afterSlot: quote.afterSlot,
    timeWindow: { from: Math.floor(quote.createdAt / 1000), until: Math.floor(quote.expiresAt / 1000) },
  }, quote.network);
  await Promise.all([1, 2].map(() => as(buyer, 'POST', path + '/funding/verify', { signature: funding.signature })));
  await as(buyer, 'POST', path + '/launch', after);

  async function claim(person, lane, title) {
    const runtime = await enroll(pilot, person, lane);
    const runtimePath = '/runtime/installations/' + runtime.id;
    await pilot.request('POST', runtimePath + '/heartbeat', { credential: runtime.credential, body: heartbeat(runtime, 1) });
    const { assignments } = await as(person, 'GET', '/me/assignments');
    const offer = assignments.find(value => value.task.title === title);
    const { assignment } = await as(person, 'POST', '/me/assignments/' + offer.id + '/accept', {
      consent: true, termsDigest: offer.termsDigest, installationId: runtime.id,
    });
    const { lease } = await pilot.request('POST', runtimePath + '/claim', { credential: runtime.credential, body: { assignmentId: offer.id } });
    return { assignment, lease, send: (operation, fields) => pilot.request('POST', '/runtime/leases/' + lease.id + '/' + operation, {
      credential: lease.credential, body: leaseProof(runtime, lease, operation, fields),
    }) };
  }
  const auto = await claim(automation, 'phone_cooperative', tasks[0].title);
  const humanWork = await claim(human, 'phone_human', tasks[1].title);
  const autoPath = '/assignments/' + auto.assignment.id;
  const humanPath = '/assignments/' + humanWork.assignment.id;
  await verifyWallet(automation, replacement);
  await auto.send('report', { outcome: 'completed', observations: [
    { action: 'describe', result: 'ready' }, { action: 'advance', result: 'advanced' }, { action: 'describe', result: 'ready' },
  ] });
  await auto.send('cleanup', { packageAbsent: true, installRestricted: true });
  await as(automation, 'POST', autoPath + '/submissions', { attemptId: auto.assignment.attempt.id, expectedVersion: 0,
    steps: ['Run the verified actions'], expected: 'Completion', actual: 'Completion', category: 'validation', result: 'passed' });
  await as(buyer, 'POST', autoPath + '/reviews', { attemptId: auto.assignment.attempt.id, version: 1, decision: 'accept', reason: 'Verified' });
  await as(buyer, 'POST', path + '/cancel', after);
  await humanWork.send('cleanup', { packageAbsent: true, installRestricted: true });
  await as(human, 'POST', humanPath + '/dispute', { reason: 'Authorized work was interrupted' });
  await as(buyer, 'POST', humanPath + '/dispute/resolve', { reason: 'conflict', decision: 'uphold' }, 404);
  await as(buyer, 'POST', path + '/funding/refund', {}, 409);
  await as(judge, 'POST', humanPath + '/dispute/resolve', { reason: 'Signed cleanup and partial terms', decision: 'award' });
  await as(outsider, 'POST', autoPath + '/payment', {}, 404);
  const first = await Promise.all([buyer, automation, buyer, automation].map(async (who, index) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await as(who, 'POST', autoPath + '/payment', {}, [200, 503]);
      if (response.status === 200) return response.result;
      assert.equal(response.result.error.code, 'settlement_rpc_unavailable');
      await delay(1_000 * (index + 1));
    }
    assert.fail('The settlement RPC remained unavailable');
  }));
  assert.equal(new Set(first.map(value => value.payout.signature)).size, 1);
  await pilot.restart();
  assert.equal((await as(buyer, 'GET', path + '/funding')).escrow.funding.signature, funding.signature);

  async function finalized(who, route, key) {
    for (let retry = 0; retry < 70; retry++) {
      const value = (await as(who, 'POST', route, {}))[key];
      if (value.state === 'finalized') return value.receipt;
      assert.notEqual(value.state, 'needs_review', JSON.stringify(value));
      await delay(700);
      pilot.clock.now += 700;
    }
    assert.fail('Expected independently finalized chain effects');
  }
  const automatic = await finalized(buyer, autoPath + '/payment', 'payout');
  assert.equal(automatic.recipient, String(automatedWallet.publicKey));
  assert.equal(automatic.amountAtoms, '700000');
  const firstWorker = createCampaignSettlementWorker(pilot.store, pilot.config);
  const competingWorker = createCampaignSettlementWorker(pilot.store, pilot.config);
  await Promise.all([firstWorker.tick(), competingWorker.tick()]);
  let partial;
  for (let retry = 0; retry < 70 && !partial; retry++) {
    const { earnings } = await as(human, 'GET', '/me/campaign-earnings');
    const payout = earnings.records.find(record => record.assignmentId === humanWork.assignment.id)?.payout;
    assert.notEqual(payout?.state, 'needs_review', JSON.stringify(payout));
    if (payout?.state === 'finalized') partial = payout.receipt;
    else {
      await delay(700);
      pilot.clock.now += 700;
      await Promise.all([firstWorker.tick(), competingWorker.tick()]);
    }
  }
  assert.ok(partial, 'The accepted partial award must settle through the durable worker');
  assert.equal(partial.amountAtoms, '200000');
  assert.equal(partial.recipient, String(humanWallet.publicKey));
  const refund = await finalized(buyer, path + '/funding/refund', 'refund');
  assert.equal(refund.amountAtoms, '800000');
  assert.equal(refund.recipient, String(funder.publicKey));
  assert.equal((await connection.getTokenAccountBalance(deposit, 'finalized')).value.amount, '0');
  const { earnings } = await as(human, 'GET', '/me/campaign-earnings');
  assert.equal(earnings.funded.find(entry => entry.network.mint === String(mint)).finalizedAtoms, '200000');
  assert.equal((await as(buyer, 'POST', path + '/funding/refund', {})).refund.signature, refund.signature);
  for (const [kind, id, receipt] of [
    ['payout', auto.assignment.id, automatic], ['payout', humanWork.assignment.id, partial], ['refund', campaign.id, refund],
  ]) {
    const independent = await verifyFinalized(connection, receipt.signature, {
      payer: String(cashier.publicKey), recipient: receipt.recipient, amountAtoms: receipt.amountAtoms,
      memo: `agus:campaign:${kind}:v1:${quote.reference}:${id}`, afterSlot: fundingProof.slot, createRecipientAccount: true,
    }, quote.network);
    assert.deepEqual(independent, receipt);
  }
  const evidence = { network: devnet ? 'disposable Devnet' : 'disposable Localnet', genesis, mint: String(mint),
    campaignId: campaign.id, funding: fundingProof, automatic, partial, refund, finalDepositAtoms: '0' };
  if (devnet && process.env.AGUS_TEST_CAMPAIGN_DEVNET_RECEIPTS === '1') {
    const cli = fileURLToPath(new URL('../../settlement/publish-receipts.mjs', import.meta.url));
    const previous = { ...process.env, AGUS_OWNER_SESSION: buyer.token };
    const publish = async () => JSON.parse((await promisify(execFile)(process.execPath, [cli, pilot.origin, campaign.id],
      { env: previous, timeout: 120_000 })).stdout);
    evidence.program = await publish();
    assert.ok(evidence.program.initializeSignature);
    assert.equal(evidence.program.receipts.length, 1);
    assert.equal(evidence.program.receipts[0].assignmentId, auto.assignment.id);
    assert.ok(evidence.program.receipts[0].signature);
    const repeated = await publish();
    assert.equal(repeated.campaign, evidence.program.campaign);
    assert.equal(repeated.receipts[0].address, evidence.program.receipts[0].address);
    assert.equal(repeated.initializeSignature, undefined);
    assert.equal(repeated.receipts[0].signature, undefined);
  }
  if (devnet) {
    await writeFile(join(devnetDirectory, 'campaign-finalized.json'), JSON.stringify(evidence, null, 2) + '\n',
      { mode: 0o600, flag: 'wx', flush: true });
  }
  console.log(JSON.stringify(evidence));
});
