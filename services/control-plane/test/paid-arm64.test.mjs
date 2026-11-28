import assert from 'node:assert/strict';
import test from 'node:test';
import { DEVNET } from '../../settlement/chain.mjs';
import { apk, enroll, heartbeat, leaseProof, review, safePolicy, startTestPilot } from '../test-support/pilot-fixtures.mjs';

test('reviewed paid ARM64 work requires finalized invite-only Devnet escrow and settles the wallet pinned at consent', async t => {
  const pilot = await startTestPilot(t, { env: { AGUS_NATIVE_PHYSICAL_PREVIEW: '1' } });
  const publisher = await pilot.register('paid-publisher');
  const contributor = await pilot.register('paid-contributor');
  const reviewer = await pilot.register('paid-independent-reviewer');
  const as = (person, method, path, body, status) =>
    pilot.request(method, path, { credential: person.token, body, status });
  const { rpc: _rpc, ...network } = DEVNET;
  const depositWallet = 'test-operator';
  const funder = 'test-publisher-wallet';
  const recipient = 'test-contributor-wallet';
  const amountAtoms = '700000';
  const transfers = [];
  let broadcast = false;
  pilot.config.campaignChain = {
    network, depositWallet, quoteWindow: () => 10, tokenAccount: wallet => wallet + '-ata',
    verifyFunding(signature, quote) {
      assert.equal(quote.amountAtoms, amountAtoms);
      assert.equal(quote.funder, funder);
      return { signature, slot: 11 };
    },
    prepareTransfer(transfer) {
      transfers.push(transfer);
      assert.equal(transfer.amountAtoms, amountAtoms);
      assert.equal(transfer.recipient, recipient);
      return { signature: 'submitted-test-payout', lastValidBlockHeight: 200 };
    },
    broadcast(transfer) { broadcast = transfer.signature === 'submitted-test-payout'; },
    inspect(signature, expected) {
      assert.equal(signature, 'submitted-test-payout');
      assert.equal(expected.recipient, recipient);
      assert.equal(expected.payer, depositWallet);
      assert.equal(expected.afterSlot, 11);
      return broadcast ? { state: 'finalized', receipt: { signature, slot: 12 } } : { state: 'pending' };
    },
  };
  pilot.config.pilot.physicalDevnet = true;
  await pilot.store.transaction(state => {
    state.users[publisher.user.id].payoutWallet = funder;
    state.users[publisher.user.id].payoutWalletVerifiedAt = pilot.clock.now;
  });

  const { project } = await as(publisher, 'POST', '/projects', { name: 'Integrated physical paid work' }, 201);
  const { build } = await as(publisher, 'POST', '/builds', { name: 'Reviewed offline fixture', projectId: project.id,
    packageName: review.packageName, sha256: review.sha256, apkBase64: apk.toString('base64') }, 201);
  const task = {
    title: 'Paid reviewed ARM64 check', instructions: 'Run the reviewed offline test.', kind: 'automated_test',
    runtimeClass: 'phone_cooperative', buildId: build.id, abi: 'arm64-v8a', count: 1,
    actions: ['describe', 'advance', 'describe'], compensation: { amountAtoms, partialAtoms: '0' },
  };
  const draft = { projectId: project.id, title: 'Paid ARM64 preview', objective: 'Test signed work through settlement.',
    deadlineAt: pilot.clock.now + 3_600_000, visibility: 'invited', contributorIds: [contributor.user.id],
    tasks: [task] };
  pilot.config.pilot.reviewerIds.add(contributor.user.id);
  await as(publisher, 'POST', '/campaigns', draft, 400);
  pilot.config.pilot.reviewerIds.add(reviewer.user.id);
  const outOfScope = await as(publisher, 'POST', '/campaigns',
    { ...draft, tasks: [{ ...task, actions: ['advance'] }] }, 400);
  assert.equal(outOfScope.error.code, 'physical_workload_unavailable');
  const { campaign } = await as(publisher, 'POST', '/campaigns', draft);
  const campaignPath = '/campaigns/' + campaign.id;
  await as(publisher, 'POST', campaignPath + '/launch', { expectedRevision: 1 }, 409);
  await as(publisher, 'POST', campaignPath + '/funding/quote', { expectedRevision: 1 });
  await as(publisher, 'POST', campaignPath + '/funding/verify', { signature: 'test-finalized-incoming-funding' });
  await as(publisher, 'POST', campaignPath + '/launch', { expectedRevision: 1 });

  const runtime = await enroll(pilot, contributor, 'phone_cooperative', 'physical-arm64');
  const installation = '/runtime/installations/' + runtime.id;
  await pilot.request('POST', installation + '/heartbeat', {
    credential: runtime.credential, body: heartbeat(runtime, 1, { ...safePolicy, abi: 'arm64-v8a' }),
  });
  const offer = async () => (await as(contributor, 'GET', '/me/assignments')).assignments[0];
  pilot.config.pilot.physicalDevnet = false;
  assert.deepEqual((await offer()).eligibleInstallationIds, []);
  pilot.config.pilot.physicalDevnet = true;
  const displayed = await offer();
  assert.deepEqual(displayed.eligibleInstallationIds, [runtime.id]);
  const accept = '/me/assignments/' + displayed.id + '/accept';
  const input = { installationId: runtime.id, consent: true, termsDigest: displayed.termsDigest };
  assert.equal((await as(contributor, 'POST', accept, input, 409)).error.code, 'wallet_required');
  await pilot.store.transaction(state => {
    state.users[contributor.user.id].payoutWallet = recipient;
    state.users[contributor.user.id].payoutWalletVerifiedAt = pilot.clock.now;
  });
  const { assignment } = await as(contributor, 'POST', accept, input);
  const claim = { credential: runtime.credential, body: { assignmentId: assignment.id } };
  pilot.config.pilot.physicalDevnet = false;
  await pilot.request('POST', installation + '/claim', { ...claim, status: 409 });
  pilot.config.pilot.physicalDevnet = true;
  const { lease } = await pilot.request('POST', installation + '/claim', claim);
  const path = '/runtime/leases/' + lease.id;
  const observation = [
    { action: 'describe', result: 'ready' }, { action: 'advance', result: 'advanced' }, { action: 'describe', result: 'ready' },
  ];
  await pilot.request('POST', path + '/report', { credential: lease.credential,
    body: leaseProof(runtime, lease, 'report', { outcome: 'completed', observations: observation }) });
  await pilot.request('POST', path + '/cleanup', { credential: lease.credential,
    body: leaseProof(runtime, lease, 'cleanup', { packageAbsent: true, installRestricted: true }) });
  const resultPath = '/assignments/' + assignment.id;
  const attemptId = assignment.attempt.id;
  await as(contributor, 'POST', resultPath + '/submissions', {
    attemptId, expectedVersion: 0, steps: ['Ran the reviewed check'], expected: 'Ready',
    actual: 'Ready', result: 'passed', category: 'validation',
  });
  await as(publisher, 'POST', resultPath + '/reviews', { attemptId, version: 1, decision: 'accept', reason: 'Verified result.' });
  await pilot.store.transaction(state => { state.users[contributor.user.id].payoutWallet = 'replacement-wallet'; });
  const earnings = async () => (await as(contributor, 'GET', '/me/account-earnings?days=7')).earnings;
  assert.equal((await earnings()).totals.pendingAtoms, amountAtoms);
  assert.equal((await as(contributor, 'POST', resultPath + '/payment', {})).payout.state, 'submitted_or_unknown');
  assert.equal((await as(publisher, 'POST', resultPath + '/payment', {})).payout.state, 'finalized');
  assert.equal((await as(contributor, 'POST', resultPath + '/payment', {})).payout.state, 'finalized');
  assert.equal(transfers.length, 1);
  const ledger = await earnings();
  assert.equal(ledger.completed, 1);
  assert.equal(ledger.totals.settledAtoms, amountAtoms);
  assert.equal(ledger.totals.pendingAtoms, '0');
  assert.equal(ledger.jobs[0].destination, recipient);
});
