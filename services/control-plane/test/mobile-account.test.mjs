import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { proof, startTestPilot } from '../test-support/pilot-fixtures.mjs';

test('phone registration is account-scoped, key-bound and independent of the runtime pilot', async t => {
  const pilot = await startTestPilot(t, { env: { AGUS_PRODUCT_PILOT: '0' } });
  const owner = await pilot.register('phone-owner');
  const outsider = await pilot.register('other-user');
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKey = key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const as = (person, method, path, body, status) => pilot.request(method, path, { credential: person.token, body, status });
  const specs = { manufacturer: 'Android', model: 'Local fixture', apiLevel: 34, batteryPercent: 89,
    canCreateProfile: false, managedProfiles: false, architecture: 'arm64-v8a', ramMiB: 6144 };
  assert.deepEqual(await as(owner, 'GET', '/me/phones'), { phones: [] });
  await as(owner, 'GET', '/me/runtime-installations', undefined, 503);
  const begin = () => as(owner, 'POST', '/me/phone-enrollments', { publicKey });
  const registration = await begin();
  const path = '/me/phone-enrollments/' + registration.id + '/complete';
  const body = { proof: proof(key.privateKey, registration.binding), specifications: specs };
  await as(outsider, 'POST', path, body, 404);
  await as(owner, 'POST', path, { ...body, specifications: { ...specs, imei: 'must not be accepted' } }, 400);
  await as(owner, 'POST', path, { ...body, proof: proof(key.privateKey, { ...registration.binding, nonce: 'changed' }) }, 403);
  const { phone } = await as(owner, 'POST', path, body);
  assert.deepEqual(phone.specifications, specs);
  assert.equal(phone.keyDigest, undefined);
  await as(owner, 'POST', path, body, 404);
  const again = await begin();
  const updated = await as(owner, 'POST', '/me/phone-enrollments/' + again.id + '/complete',
    { proof: proof(key.privateKey, again.binding), specifications: { ...specs, batteryPercent: 85 } });
  assert.equal(updated.phone.id, phone.id);
  assert.equal(updated.phone.specifications.batteryPercent, 85);
  await pilot.restart();
  const phonePath = '/me/phones/' + phone.id;
  await as(outsider, 'PATCH', phonePath, { label: 'Unauthorized' }, 404);
  assert.equal((await as(owner, 'PATCH', phonePath, { label: 'My phone' })).phone.label, 'My phone');
  assert.deepEqual((await as(outsider, 'GET', '/me/phones')).phones, []);
  assert.equal((await as(owner, 'DELETE', phonePath)).removed, true);
  assert.deepEqual((await as(owner, 'GET', '/me/phones')).phones, []);
});

test('account earnings retain cumulative Devnet USDC across periods and represent genuine zero independently of enrollment', async t => {
  const pilot = await startTestPilot(t, { env: { AGUS_PRODUCT_PILOT: '0' } });
  const owner = await pilot.register('earner');
  const credential = owner.token;
  const earnings = async days => (await pilot.request('GET', '/me/account-earnings?days=' + days, { credential })).earnings;
  const empty = await earnings(7);
  assert.equal(empty.buckets.length, 7);
  assert.ok(empty.buckets.every(point => point.settledAtoms === '0'));
  assert.equal(empty.completed, 0);
  const network = { cluster: 'devnet', mint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' };
  const day = 86_400_000;
  await pilot.store.transaction(state => {
    const contributorId = owner.user.id;
    state.compensation.old = { contributorId, network, amountAtoms: '1000000',
      payout: { state: 'finalized', finalizedAt: pilot.clock.now - 15 * day } };
    state.compensation.new = { contributorId, network, amountAtoms: '250000',
      payout: { state: 'finalized', finalizedAt: pilot.clock.now - day } };
    state.compensation.pending = { contributorId, network, amountAtoms: '45000' };
    state.compensation.otherAsset = { contributorId, network: { ...network, cluster: 'localnet' }, amountAtoms: '80000' };
    state.compensation.otherUser = { contributorId: 'other', network, amountAtoms: '90000' };
    state.assignments.completed = { id: 'completed', state: 'accepted', attempt: { contributorId } };
  });
  const week = await earnings(7);
  assert.equal(week.buckets[0].settledAtoms, '1000000');
  assert.equal(week.buckets.at(-1).settledAtoms, '1250000');
  assert.equal(week.totals.pendingAtoms, '45000');
  assert.equal(week.jobs.length, 1);
  assert.equal((await earnings(30)).jobs.length, 2);
  assert.equal((await earnings(90)).buckets[0].settledAtoms, '0');
  assert.equal(week.completed, 1);
});
