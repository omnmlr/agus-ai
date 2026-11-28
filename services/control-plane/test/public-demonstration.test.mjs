import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { installPublicDemonstration } from '../src/public-demonstration.mjs';
import { pilotConfig } from '../src/pilot-policy.mjs';
import { apk, enroll, heartbeat, leaseProof, safePolicy, startTestPilot } from '../test-support/pilot-fixtures.mjs';

test('public hosted policy has no member or reviewer prerequisite and publisher roles stay explicit', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const config = pilotConfig({
    AGUS_PRODUCT_PILOT: 'public-demo', NODE_ENV: 'production', AGUS_DATABASE_URL: 'postgres://fixture',
    AGUS_PUBLIC_ORIGIN: 'https://agusai.grindcity.app',
    AGUS_NATIVE_MANIFEST_PKCS8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  });
  assert.equal(config.tier, 'public-demo');
  assert.equal(config.memberIds, null);
  assert.equal(config.publisherIds.size, 0);
  assert.equal(config.reviewerIds.size, 0);
});

test('a judge can finish the public emulator demo without a reviewer, publisher, or wallet', async t => {
  const pilot = await startTestPilot(t);
  Object.assign(pilot.config.pilot, {
    publicAccess: true, tier: 'public-demo', physicalPreview: true, memberIds: null,
  });
  await installPublicDemonstration(pilot.store, pilot.config.pilot, apk, 'a'.repeat(64), pilot.clock.now);
  const judge = await pilot.register('judge');
  const other = await pilot.register('other-judge');
  const as = (person, method, path, body, status) =>
    pilot.request(method, path, { credential: person.token, body, status });
  await as(judge, 'POST', '/campaigns', {}, 404);
  await as(judge, 'POST', '/campaigns/any-id/funding/quote', {}, 404);
  assert.equal((await as(judge, 'GET', '/me/account-earnings?days=7')).earnings.completed, 0);
  assert.deepEqual((await as(judge, 'GET', '/me/assignments')).assignments, []);
  const device = await enroll(pilot, judge, 'phone_cooperative', 'demo-emulator');
  const path = '/runtime/installations/' + device.id;
  const signal = (sequence, policy) => pilot.request('POST', path + '/heartbeat', {
    credential: device.credential, body: heartbeat(device, sequence, policy),
  });
  assert.equal((await signal(1, { ...safePolicy, abi: 'arm64-v8a' })).installation.readiness, 'unavailable');
  assert.deepEqual((await as(judge, 'GET', '/me/assignments')).assignments, []);
  await signal(2, safePolicy);
  const { assignments: [offer] } = await as(judge, 'GET', '/me/assignments');
  assert.deepEqual(offer.eligibleInstallationIds, [device.id]);
  assert.equal(offer.terms.compensation, undefined);
  assert.equal(offer.terms.trainingEligible, false);
  const accept = '/me/assignments/' + offer.id + '/accept';
  const scope = { installationId: device.id, termsDigest: offer.termsDigest, consent: true };
  await as(other, 'POST', accept, scope, 404);
  await as(judge, 'POST', accept, { ...scope, consent: false }, 409);
  const { assignment } = await as(judge, 'POST', accept, scope);
  const { lease } = await pilot.request('POST', path + '/claim', {
    credential: device.credential, body: { assignmentId: offer.id },
  });
  const document = JSON.parse(Buffer.from(lease.manifest.payload, 'base64'));
  assert.equal(document.deviceTarget, 'demo-emulator');
  assert.deepEqual(document.actions, ['describe', 'advance', 'describe']);
  const leasePath = '/runtime/leases/' + lease.id;
  assert.deepEqual(await pilot.request('GET', leasePath + '/build', { credential: lease.credential }), apk);
  const resultPath = '/assignments/' + offer.id;
  const attemptId = assignment.attempt.id;
  const submission = { attemptId, expectedVersion: 0, steps: ['Ran the reviewed check'],
    expected: 'Ready', actual: 'Ready', result: 'passed', category: 'validation' };
  await as(judge, 'POST', resultPath + '/submissions', submission, 409);
  await pilot.request('POST', leasePath + '/report', { credential: lease.credential,
    body: leaseProof(device, lease, 'report', { outcome: 'completed', observations: [
      { action: 'describe', result: 'ready' }, { action: 'advance', result: 'advanced' }, { action: 'describe', result: 'ready' },
    ] }),
  });
  await pilot.request('POST', leasePath + '/cleanup', { credential: lease.credential,
    body: leaseProof(device, lease, 'cleanup', { packageAbsent: true, installRestricted: true }) });
  const { assignment: completed } = await as(judge, 'POST', resultPath + '/submissions', submission);
  assert.equal(completed.state, 'accepted');
  const { earnings } = await as(judge, 'GET', '/me/account-earnings?days=7');
  assert.equal(earnings.completed, 1);
  assert.equal(earnings.totals.settledAtoms, '0');
});
