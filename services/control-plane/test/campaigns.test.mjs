import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyNativeReceipt } from '../../../packages/developer-client/src/native-receipt.mjs';
import { apk, enroll, heartbeat, leaseProof, review, safePolicy, startTestPilot } from '../test-support/pilot-fixtures.mjs';

const answers = {
  sequence: ['continue', 'review', 'continue'], expectedCode: 'single_continue', actualCode: 'multiple_continue',
  evidenceNote: 'The fixture proceeds twice instead of once.', walletAnswer: 'finalized_effects',
};

async function setup(t, options) {
  const pilot = await startTestPilot(t, options);
  const developer = await pilot.register('buyer');
  const first = await pilot.register('reviewer-one');
  const second = await pilot.register('reviewer-two');
  const as = (person, method, path, body, status, key) =>
    pilot.request(method, path, { credential: person.token, body, status, key });
  const { project } = await as(developer, 'POST', '/projects', { name: 'Pilot' }, 201);
  const { build } = await as(developer, 'POST', '/builds', {
    name: 'Test-only release', projectId: project.id, packageName: review.packageName,
    sha256: review.sha256, apkBase64: apk.toString('base64'),
  }, 201);
  const human = { title: 'Reproduce duplicate action', instructions: 'Reproduce the action twice and report the difference.',
    kind: 'human_test', buildId: build.id, runtimeClass: 'phone_human', count: 2, testUnits: 5,
    trainingEligible: true };
  const draft = { projectId: project.id, title: 'Release assurance', objective: 'Find an onboarding defect',
    tasks: [human, { ...human, title: 'Launch on dedicated', kind: 'automated_test', runtimeClass: 'dedicated_runner',
      count: 1, testUnits: 0, trainingEligible: false }], deadlineAt: pilot.clock.now + 3_600_000, budgetTestUnits: 10 };
  const { campaign } = await as(developer, 'POST', '/campaigns', draft, 200, 'create-release');
  assert.equal((await as(developer, 'POST', '/campaigns', draft, 200, 'create-release')).campaign.id, campaign.id);
  await as(developer, 'POST', '/campaigns', { ...draft, title: 'Different intent' }, 409, 'create-release');
  const path = '/campaigns/' + campaign.id;
  await as(first, 'GET', path, undefined, 404);
  const edited = await as(developer, 'PATCH', path, { expectedRevision: 1, draft });
  assert.equal(edited.campaign.revision, 2);
  await as(developer, 'PATCH', path, { expectedRevision: 1, draft }, 409);
  await as(developer, 'POST', path + '/launch', { expectedRevision: 2 });
  await as(developer, 'PATCH', path, { expectedRevision: 2, draft }, 409);
  const { assignments: unqualified } = await as(first, 'GET', '/me/assignments');
  assert.equal(unqualified.length, 0);
  return { pilot, developer, first, second, as, path };
}

async function qualify(pilot, as, person) {
  const { exercise } = await as(person, 'GET', '/me/qualifications');
  const qualification = await as(person, 'POST', '/me/qualifications/' + exercise.version + '/submissions', answers);
  assert.deepEqual(qualification.skills, ['human_reproduction', 'wallet_fundamentals']);
  const runtime = await enroll(pilot, person, 'phone_human');
  await pilot.request('POST', '/runtime/installations/' + runtime.id + '/heartbeat',
    { credential: runtime.credential, body: heartbeat(runtime, 1) });
  return runtime;
}

async function executeHuman({ pilot, as, person, runtime, offer, accepted, correction }) {
  const { lease } = await pilot.request('POST', '/runtime/installations/' + runtime.id + '/claim',
    { credential: runtime.credential, body: { assignmentId: offer.id } });
  const manifest = JSON.parse(Buffer.from(lease.manifest.payload, 'base64'));
  assert.deepEqual(manifest.actions, []);
  const body = { attemptId: accepted.attempt.id, expectedVersion: 0, steps: ['Tap Continue', 'Return to review', 'Tap Continue'],
    expected: 'One submission per session', actual: 'Two submissions were observed', result: 'failed',
    category: correction ? 'agent_correction' : 'bug', ...(correction && { correction }) };
  await as(person, 'POST', '/assignments/' + offer.id + '/submissions', body, 409);
  const prefix = '/runtime/leases/' + lease.id;
  await pilot.request('POST', prefix + '/report', { credential: lease.credential,
    body: leaseProof(runtime, lease, 'report', { outcome: 'completed', observations: [] }) });
  await pilot.request('POST', prefix + '/cleanup', { credential: lease.credential,
    body: leaseProof(runtime, lease, 'cleanup', { packageAbsent: true, installRestricted: true }) });
  if (correction) {
    const path = '/assignments/' + offer.id + '/submissions';
    await as(person, 'POST', path, { ...body, category: 'bug' }, 400);
    await as(person, 'POST', path, { ...body, correction: { ...correction, actionIndex: 1 } }, 400);
  }
  return { body, submitted: await as(person, 'POST', '/assignments/' + offer.id + '/submissions', body) };
}

test('campaign reservation, native human submission, revision, review and earnings are tenant-scoped and atomic', async t => {
  const { pilot, developer, first, second, as, path } = await setup(t);
  const one = await qualify(pilot, as, first);
  const two = await qualify(pilot, as, second);
  const { assignments: offers } = await as(first, 'GET', '/me/assignments');
  assert.equal(offers.length, 2);
  const [a, b] = offers;
  const route = '/me/assignments/' + a.id + '/accept';
  await as(first, 'POST', route, { termsDigest: a.termsDigest, installationId: two.id, consent: true }, 409);
  const results = await Promise.all([[first, one], [second, two]].map(([person, runtime]) =>
    pilot.request('POST', route, { credential: person.token,
      body: { termsDigest: a.termsDigest, installationId: runtime.id, consent: true }, status: [200, 404] })));
  const winnerIndex = results.findIndex(result => result.status === 200);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  const [winner, runtime, loser, loserRuntime] = winnerIndex === 0 ? [first, one, second, two] : [second, two, first, one];
  const { body } = await executeHuman({ pilot, as, person: winner, runtime, offer: a,
    accepted: results[winnerIndex].result.assignment });
  const receiptPath = '/assignments/' + a.id + '/receipt';
  await as(loser, 'GET', receiptPath, undefined, 404);
  const { receipt } = await as(developer, 'GET', receiptPath);
  const issuer = pilot.manifestKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const verified = verifyNativeReceipt(receipt, issuer);
  assert.equal(verified.assignmentId, a.id);
  assert.equal(verified.cleanupConfirmed, true);
  assert.throws(() => verifyNativeReceipt(receipt, receipt.publicKey), /key or algorithm differs/);
  assert.throws(() => verifyNativeReceipt({ ...receipt, publicKey: issuer }, issuer), /bind the installation key/);
  assert.throws(() => verifyNativeReceipt({ ...receipt, report: { ...receipt.report, sha256: '0'.repeat(64) } }, issuer),
    /digest or signature verification failed/);
  const reviewBody = { attemptId: body.attemptId, version: 1, decision: 'revise', reason: 'Add the review-screen transition' };
  await as(winner, 'POST', '/assignments/' + a.id + '/reviews', reviewBody, 404);
  await as(developer, 'POST', '/assignments/' + a.id + '/reviews', reviewBody);
  await as(winner, 'POST', '/assignments/' + a.id + '/submissions', { ...body, expectedVersion: 1 });
  const approval = { ...reviewBody, version: 2, decision: 'accept' };
  const approvals = await Promise.all([0, 1].map(() => pilot.request('POST', '/assignments/' + a.id + '/reviews',
    { credential: developer.token, body: approval, status: [200, 409] })));
  assert.equal(approvals.filter(result => result.status === 200).length, 1);
  assert.equal((await as(winner, 'GET', '/me/campaign-earnings')).earnings.testUnits, 5);
  const { assignment: accepted } = await as(loser, 'POST', '/me/assignments/' + b.id + '/accept',
    { termsDigest: b.termsDigest, installationId: loserRuntime.id, consent: true });
  const finished = await executeHuman({ pilot, as, person: loser, runtime: loserRuntime, offer: b, accepted });
  await as(developer, 'POST', '/assignments/' + b.id + '/reviews',
    { ...approval, attemptId: finished.body.attemptId, version: 1 });
  const { report } = await as(developer, 'GET', path + '/report');
  assert.deepEqual(report.cells.map(cell => [cell.planned, cell.accepted, cell.failed, cell.missing]), [[2, 2, 2, 0], [1, 0, 0, 1]]);
  assert.equal(report.acceptedTestUnits, 10);
  assert.equal(report.reservedTestUnits, 0);
  await as(first, 'GET', path + '/report', undefined, 404);
});

test('correction accepts only a completed recorded action and exports bounded authorized fields', async t => {
  const { pilot, developer, first, as, path } = await setup(t);
  const original = (await as(developer, 'GET', path)).campaign.revisions[1];
  const { projectId } = original;
  const buildId = original.tasks[0].buildId;
  const { run } = await as(developer, 'POST', '/runs', {
    projectId, buildId, scenario: 'app-launch', mode: 'agent', allocation: 'marketplace',
  }, 201);
  // Seed the completed agent reference. Dedicated Android execution has its own acceptance workflow.
  await pilot.store.transaction(state => {
    Object.assign(state.runs[run.id], { state: 'completed', receipt: { id: 'synthetic-reference' } });
    state.actions[run.id] = [{ type: 'tap', state: 'completed' }, { type: 'tap', state: 'queued' }];
  });
  const { campaign } = await as(developer, 'POST', '/campaigns', {
    projectId, title: 'Review an agent choice', objective: 'Identify a better bounded action',
    deadlineAt: original.deadlineAt, tasks: [{ title: 'Correct the recorded tap', instructions: 'Choose a reviewed alternative.',
      buildId, kind: 'agent_correction', runtimeClass: 'phone_human', referenceRunId: run.id, count: 1, trainingEligible: true }],
  });
  const campaignPath = '/campaigns/' + campaign.id;
  await as(developer, 'POST', campaignPath + '/launch', { expectedRevision: 1 });
  const runtime = await qualify(pilot, as, first);
  const { assignments } = await as(first, 'GET', '/me/assignments');
  const offer = assignments.find(assignment => assignment.campaignId === campaign.id);
  assert.equal(Object.hasOwn(offer.task, 'referenceRunId'), false);
  const { assignment } = await as(first, 'POST', '/me/assignments/' + offer.id + '/accept',
    { termsDigest: offer.termsDigest, installationId: runtime.id, consent: true });
  const correction = { actionIndex: 0, actualAction: 'tap', suggestedAction: 'describe' };
  const { body } = await executeHuman({ pilot, as, person: first, runtime, offer, accepted: assignment, correction });
  await as(developer, 'POST', '/assignments/' + offer.id + '/reviews',
    { attemptId: body.attemptId, version: 1, decision: 'accept', reason: 'Verified scoped correction.' });
  for (const participant of [first, developer]) {
    await as(participant, 'PUT', '/me/assignments/' + offer.id + '/training-consent', { termsDigest: offer.termsDigest, grant: true });
  }
  const exportPath = campaignPath + '/exports';
  const prepared = await as(developer, 'POST', exportPath, { purpose: 'training', assignmentIds: [offer.id] });
  const { export: delivery } = await as(developer, 'GET', exportPath + '/' + prepared.export.id);
  assert.deepEqual(delivery.data.rows[0].correction, correction);
  assert.equal(JSON.stringify(delivery.data).includes(run.id), false);
  assert.equal(JSON.stringify(delivery.data).includes(body.actual), false);
});

const databaseUrl = process.env.AGUS_TEST_PRODUCT_DATABASE_URL;
test('Postgres preserves campaign data and serializes competing claims across service restart', { skip: !databaseUrl }, async t => {
  const { pilot, developer, first, as, path } = await setup(t, { databaseUrl });
  const runtime = await qualify(pilot, as, first);
  const [offer] = (await as(first, 'GET', '/me/assignments')).assignments
    .filter(row => row.campaignId === path.split('/').at(-1));
  const { assignment } = await as(first, 'POST', '/me/assignments/' + offer.id + '/accept',
    { termsDigest: offer.termsDigest, installationId: runtime.id, consent: true });
  await pilot.restart();
  const claim = () => pilot.request('POST', '/runtime/installations/' + runtime.id + '/claim',
    { credential: runtime.credential, body: { assignmentId: offer.id }, status: [200, 409] });
  assert.deepEqual((await Promise.all([claim(), claim()])).map(value => value.status).sort(), [200, 409]);
  const { report } = await as(developer, 'GET', path + '/report');
  assert.equal(report.assignments.find(row => row.id === offer.id).attempt.id, assignment.attempt.id);
});

test('redacted export requires both purpose grants, rejects foreign access and invalidates withdrawn packages', async t => {
  const { pilot, developer, first, second, as, path } = await setup(t);
  const runtime = await qualify(pilot, as, first);
  const [offer] = (await as(first, 'GET', '/me/assignments')).assignments
    .filter(row => row.campaignId === path.split('/').at(-1));
  const { assignment } = await as(first, 'POST', '/me/assignments/' + offer.id + '/accept',
    { termsDigest: offer.termsDigest, installationId: runtime.id, consent: true });
  const executed = await executeHuman({ pilot, as, person: first, runtime, offer, accepted: assignment });
  await as(developer, 'POST', '/assignments/' + offer.id + '/reviews',
    { attemptId: executed.body.attemptId, version: 1, decision: 'accept', reason: 'Scoped proof' });
  const routes = path + '/exports';
  const body = { purpose: 'training', assignmentIds: [offer.id] };
  const agreement = '/me/assignments/' + offer.id + '/training-consent';
  await as(developer, 'POST', routes, body, 403);
  await as(second, 'PUT', agreement, { termsDigest: offer.termsDigest, grant: true }, 404);
  await as(developer, 'PUT', agreement, { termsDigest: offer.termsDigest, grant: true });
  await as(developer, 'POST', routes, body, 403);
  await as(first, 'PUT', agreement, { termsDigest: offer.termsDigest, grant: true });
  const { export: output } = await as(developer, 'POST', routes, body);
  await as(first, 'GET', routes + '/' + output.id, undefined, 404);
  const delivered = (await as(developer, 'GET', routes + '/' + output.id)).export;
  assert.equal(delivered.sha256, output.sha256);
  assert.equal(delivered.data.rows[0].result, 'failed');
  assert.doesNotMatch(JSON.stringify(delivered), /Tap Continue|Two submissions|@example|attemptId/);
  await as(first, 'DELETE', agreement);
  await as(developer, 'GET', routes + '/' + output.id, undefined, 403);
  await as(first, 'PUT', agreement, { termsDigest: offer.termsDigest, grant: true });
  await as(developer, 'GET', routes + '/' + output.id, undefined, 403);
  pilot.clock.now += 32 * 86_400_000;
  const renewed = await pilot.request('POST', '/auth/login',
    { body: { email: developer.user.email, password: 'disposable test only' } });
  const { report } = await as(renewed, 'GET', path + '/report');
  assert.equal(report.cells[0].failed, 1);
  assert.deepEqual(report.assignments[0].attempt.submissions, []);
  const stored = await pilot.store.transaction(state => state.assignments[offer.id].attempt.submissions[0]);
  assert.equal(stored.evidence, undefined);
  assert.deepEqual(stored.finding, { category: 'bug', result: 'failed' });
  await as(renewed, 'GET', '/assignments/' + offer.id + '/receipt', undefined, 404);
});

test('physical ARM64 pilot gates offers and grants and completes submission or emergency cleanup', async t => {
  const deviceTarget = 'physical-arm64';
  const { pilot, developer, first, as } = await setup(t, { env: { AGUS_NATIVE_PHYSICAL_PREVIEW: '1' } });
  await as(first, 'POST', '/me/qualifications/duplicate-onboarding-v1/submissions', answers);
  const enrollment = { deviceTarget, runtimeClass: 'phone_human', appVersion: '1', policyVersion: 'managed-profile-v1' };
  pilot.config.pilot.physicalPreview = false;
  await as(first, 'POST', '/me/runtime-enrollments', enrollment, 403);
  pilot.config.pilot.physicalPreview = true;
  await as(first, 'POST', '/me/runtime-enrollments', { ...enrollment, runtimeClass: 'dedicated_runner' }, 403);
  const runtime = await enroll(pilot, first, 'phone_human', deviceTarget);
  assert.equal(runtime.binding.deviceTarget, deviceTarget);
  assert.equal(runtime.installation.deviceTarget, deviceTarget);
  let sequence = 0;
  const arm64 = { ...safePolicy, abi: 'arm64-v8a' };
  const installationPath = '/runtime/installations/' + runtime.id;
  const signal = async policy => (await pilot.request('POST', installationPath + '/heartbeat', {
    credential: runtime.credential, body: heartbeat(runtime, ++sequence, policy),
  })).installation.readiness;
  assert.equal(await signal(safePolicy), 'unavailable');
  assert.equal(await signal({ ...arm64, profileOwner: false }), 'unavailable');
  assert.equal(await signal({ ...arm64, foreground: false }), 'unavailable');
  assert.equal(await signal(arm64), 'ready');

  const { project } = await as(developer, 'POST', '/projects', { name: 'Physical fixture' }, 201);
  const { build } = await as(developer, 'POST', '/builds', {
    name: 'Reviewed fixture', projectId: project.id, packageName: review.packageName,
    sha256: review.sha256, apkBase64: apk.toString('base64'),
  }, 201);
  const task = { title: 'Physical completed test', instructions: 'Launch the reviewed offline fixture.',
    kind: 'human_test', buildId: build.id, runtimeClass: 'phone_human', abi: 'arm64-v8a', count: 1 };
  const { campaign } = await as(developer, 'POST', '/campaigns', {
    projectId: project.id, title: 'Physical safety test', objective: 'Observe the managed profile lifecycle.',
    tasks: [task, { ...task, title: 'Physical owner stop' }, { ...task, title: 'Physical disabled' },
      { ...task, title: 'Excluded training', trainingEligible: true }],
    deadlineAt: pilot.clock.now + 3_600_000, budgetTestUnits: 0, visibility: 'invited', contributorIds: [first.user.id],
  });
  await as(developer, 'POST', '/campaigns/' + campaign.id + '/launch', { expectedRevision: 1 });
  const { assignments } = await as(first, 'GET', '/me/assignments');
  const completed = assignments.find(item => item.task.title === task.title);
  const interrupted = assignments.find(item => item.task.title === 'Physical owner stop');
  const disabled = assignments.find(item => item.task.title === 'Physical disabled');
  const ineligible = assignments.find(item => item.task.title === 'Excluded training');
  const accept = (offer, status) => as(first, 'POST', '/me/assignments/' + offer.id + '/accept',
    { termsDigest: offer.termsDigest, installationId: runtime.id, consent: true }, status);
  assert.deepEqual(completed.eligibleInstallationIds, [runtime.id]);
  assert.deepEqual(ineligible.eligibleInstallationIds, []);
  await accept(ineligible, 409);
  const claim = async offer => (await pilot.request('POST', installationPath + '/claim',
    { credential: runtime.credential, body: { assignmentId: offer.id } })).lease;
  const finish = async (lease, complete) => {
    const prefix = '/runtime/leases/' + lease.id;
    const document = JSON.parse(Buffer.from(lease.manifest.payload, 'base64'));
    assert.equal(document.deviceTarget, deviceTarget);
    assert.equal(document.build.sha256, review.sha256);
    assert.deepEqual(await pilot.request('GET', prefix + '/build', { credential: lease.credential }), apk);
    const signed = (path, kind, fields, status) => pilot.request('POST', prefix + '/' + path,
      { credential: lease.credential, body: leaseProof(runtime, lease, kind, fields), status });
    if (complete) {
      await signed('report', 'report', { outcome: 'completed', observations: [] });
    } else {
      const stopped = await signed('stop', 'owner_stop', {});
      assert.equal(stopped.lease.stop.reason, 'owner_stop');
      await pilot.request('GET', prefix + '/build', { credential: lease.credential, status: 409 });
      await signed('report', 'report', { outcome: 'completed', observations: [] }, 409);
    }
    await signed('cleanup', 'cleanup', { packageAbsent: false, installRestricted: true }, 409);
    await signed('cleanup', 'cleanup', { packageAbsent: true, installRestricted: true });
  };

  const { assignment } = await accept(completed);
  await finish(await claim(completed), true);
  const submission = await as(first, 'POST', '/assignments/' + completed.id + '/submissions', {
    attemptId: assignment.attempt.id, expectedVersion: 0, steps: ['Opened the reviewed fixture'],
    expected: 'The fixture opens', actual: 'The fixture opened', result: 'passed', category: 'validation',
  });
  assert.equal(submission.assignment.state, 'submitted');

  assert.equal(await signal(arm64), 'ready');
  await accept(interrupted);
  await finish(await claim(interrupted), false);
  const afterStop = await as(first, 'GET', '/me/assignments');
  assert.equal(afterStop.assignments.find(item => item.id === interrupted.id).state, 'interrupted');

  assert.equal(await signal(arm64), 'ready');
  await accept(disabled);
  const lease = await claim(disabled);
  pilot.config.pilot.physicalPreview = false;
  const path = '/runtime/leases/' + lease.id;
  await pilot.request('GET', path + '/build', { credential: lease.credential, status: 404 });
  const retired = await pilot.request('GET', path, { credential: lease.credential });
  assert.equal(retired.lease.stop.reason, 'preview_authorization_removed');
  await pilot.request('POST', path + '/cleanup', { credential: lease.credential,
    body: leaseProof(runtime, lease, 'cleanup', { packageAbsent: true, installRestricted: true }) });
});

test('physical cooperative preview admits the fixed offline action contract only', async t => {
  const { pilot, developer, first, as } = await setup(t, { env: { AGUS_NATIVE_PHYSICAL_PREVIEW: '1' } });
  const runtime = await enroll(pilot, first, 'phone_cooperative', 'physical-arm64');
  const installation = '/runtime/installations/' + runtime.id;
  await pilot.request('POST', installation + '/heartbeat', {
    credential: runtime.credential, body: heartbeat(runtime, 1, { ...safePolicy, abi: 'arm64-v8a' }),
  });
  const { project } = await as(developer, 'POST', '/projects', { name: 'Cooperative ARM64 fixture' }, 201);
  const { build } = await as(developer, 'POST', '/builds', {
    name: 'Permissionless fixture', projectId: project.id, packageName: review.packageName,
    sha256: review.sha256, apkBase64: apk.toString('base64'),
  }, 201);
  const approved = { title: 'Approved Android check', instructions: 'Run the reviewed app check.',
    kind: 'automated_test', buildId: build.id, runtimeClass: 'phone_cooperative', abi: 'arm64-v8a', count: 1,
    actions: ['describe', 'advance', 'describe'] };
  const { campaign } = await as(developer, 'POST', '/campaigns', {
    projectId: project.id, title: 'ARM64 cooperative scope', objective: 'Limit execution to a reviewed fixed plan.',
    deadlineAt: pilot.clock.now + 3_600_000, budgetTestUnits: 0, visibility: 'invited', contributorIds: [first.user.id],
    tasks: [approved, { ...approved, title: 'Outside approved action plan', actions: ['advance'] }],
  });
  await as(developer, 'POST', '/campaigns/' + campaign.id + '/launch', { expectedRevision: 1 });
  const { assignments } = await as(first, 'GET', '/me/assignments');
  const valid = assignments.find(item => item.task.title === approved.title);
  const invalid = assignments.find(item => item.task.title === 'Outside approved action plan');
  assert.deepEqual(valid.eligibleInstallationIds, [runtime.id]);
  assert.deepEqual(invalid.eligibleInstallationIds, []);
  const { assignment } = await as(first, 'POST', '/me/assignments/' + valid.id + '/accept',
    { installationId: runtime.id, consent: true, termsDigest: valid.termsDigest });
  const { lease } = await pilot.request('POST', installation + '/claim',
    { credential: runtime.credential, body: { assignmentId: valid.id } });
  const manifest = JSON.parse(Buffer.from(lease.manifest.payload, 'base64'));
  assert.equal(manifest.deviceTarget, 'physical-arm64');
  assert.deepEqual(manifest.actions, approved.actions);
  const path = '/runtime/leases/' + lease.id;
  const { report } = await pilot.request('POST', path + '/report', {
    credential: lease.credential, body: leaseProof(runtime, lease, 'report', { outcome: 'completed', observations: [
      { action: 'describe', result: 'ready' }, { action: 'advance', result: 'advanced' }, { action: 'describe', result: 'ready' },
    ] }),
  });
  assert.equal(report.evaluation, 'passed');
  await pilot.request('POST', path + '/cleanup', { credential: lease.credential,
    body: leaseProof(runtime, lease, 'cleanup', { packageAbsent: true, installRestricted: true }) });
  const result = await as(first, 'POST', '/assignments/' + valid.id + '/submissions', {
    attemptId: assignment.attempt.id, expectedVersion: 0, steps: ['Ran the reviewed app check'],
    expected: 'Ready', actual: 'Ready', result: 'passed', category: 'validation',
  });
  assert.equal(result.assignment.state, 'submitted');
});
