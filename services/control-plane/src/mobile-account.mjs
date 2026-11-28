import { randomUUID } from 'node:crypto';
import { digest, readJson, requireCondition, stableJson, token } from './security.mjs';
import { conflict, exact, integer, missing, own, p256PublicKey, verifyNativeProof } from './pilot-policy.mjs';

const day = 86_400_000;
const devnetUsdc = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const textFields = ['manufacturer', 'model', 'deviceName', 'androidVersion', 'processor', 'architecture', 'network'];
const numericFields = {
  apiLevel: [1, 100], cores: [1, 1024], ramMiB: [0, 1_048_576], availableMiB: [0, 100_000_000], batteryPercent: [0, 100],
};
const booleanFields = ['charging', 'secureLock', 'managedProfiles', 'canCreateProfile', 'existingProfile'];

function label(value, maximum) {
  requireCondition(typeof value === 'string' && value.length <= maximum && value.trim() &&
    !/[\u0000-\u001f\u007f]/u.test(value), 'Enter a valid device name');
  return value.trim();
}

function specifications(input) {
  exact(input, [...textFields, ...Object.keys(numericFields), ...booleanFields], 'phone specifications');
  const normalized = {};
  for (const key of textFields) if (input[key] !== undefined) normalized[key] = label(input[key], 120);
  for (const [key, [min, max]] of Object.entries(numericFields)) {
    if (input[key] !== undefined) normalized[key] = integer(input[key], min, max, key);
  }
  for (const key of booleanFields) {
    if (input[key] === undefined) continue;
    requireCondition(typeof input[key] === 'boolean', 'Invalid device capability');
    normalized[key] = input[key];
  }
  return normalized;
}

function publicPhone({ keyDigest: _key, ownerId: _owner, ...phone }) { return phone; }

function phoneEnrollment(state, user, input, now) {
  exact(input, ['publicKey'], 'phone registration');
  const key = p256PublicKey(input.publicKey);
  const keyDigest = digest(key.export({ type: 'spki', format: 'der' }));
  const binding = { purpose: 'agus.phone.registration.v1', account: user.id, nonce: token(), keyDigest };
  for (const [id, entry] of Object.entries(state.phoneEnrollments)) {
    if (entry.expiresAt <= now || (entry.ownerId === user.id && entry.binding.keyDigest === keyDigest)) {
      delete state.phoneEnrollments[id];
    }
  }
  conflict(Object.values(state.phoneEnrollments).filter(entry => entry.ownerId === user.id).length < 8,
    'Too many pending registrations. Try again shortly.');
  const id = randomUUID();
  state.phoneEnrollments[id] = { ownerId: user.id, publicKey: input.publicKey, binding, expiresAt: now + 5 * 60_000 };
  return { id, binding };
}

function finishPhone(state, user, id, input, now) {
  exact(input, ['proof', 'specifications'], 'phone registration proof');
  const pending = own(state.phoneEnrollments, id);
  missing(pending?.ownerId === user.id, 'Registration');
  conflict(pending.expiresAt > now, 'Registration expired. Try again.', 'registration_expired');
  const { value } = verifyNativeProof(pending.publicKey, input.proof);
  requireCondition(stableJson(value) === stableJson(pending.binding), 'Registration proof differs', 'invalid_proof', 403);
  const observed = specifications(input.specifications);
  const phones = Object.values(state.phones).filter(entry => entry.ownerId === user.id);
  let phone = phones.find(entry => entry.keyDigest === pending.binding.keyDigest);
  if (!phone) {
    conflict(phones.length < 30, 'Unregister an old phone before adding another');
    phone = { id: randomUUID(), ownerId: user.id, keyDigest: pending.binding.keyDigest,
      label: observed.deviceName ?? observed.model ?? 'Android phone', registeredAt: new Date(now).toISOString() };
    state.phones[phone.id] = phone;
  }
  phone.specifications = observed;
  phone.updatedAt = new Date(now).toISOString();
  delete state.phoneEnrollments[id];
  return { phone: publicPhone(phone) };
}

function accountEarnings(state, user, days, now) {
  const end = Math.floor(now / day) * day + day;
  const start = end - days * day;
  const date = value => new Date(value).toISOString().slice(0, 10);
  const entries = Object.values(state.compensation).filter(entry => entry.contributorId === user.id);
  let settled = 0n;
  let pending = 0n;
  let review = 0n;
  let prior = 0n;
  const daily = new Map();
  const payouts = [];
  for (const entry of entries) {
    if (entry.network?.cluster !== 'devnet' || entry.network.mint !== devnetUsdc || !entry.amountAtoms) continue;
    const amount = BigInt(entry.amountAtoms);
    const payout = entry.payout;
    if (payout?.state === 'finalized') {
      settled += amount;
      const finalized = payout.finalizedAt ?? payout.lastSubmittedAt;
      if (Number.isFinite(finalized)) {
        if (finalized < start) prior += amount;
        else if (finalized < end) {
          const key = date(finalized);
          daily.set(key, (daily.get(key) ?? 0n) + amount);
          payouts.push({ state: 'finalized', amountAtoms: amount.toString(), signature: payout.signature,
            destination: entry.payoutWallet, acceptedAt: new Date(finalized).toISOString() });
        }
      }
    } else if (payout?.state === 'needs_review') review += amount;
    else pending += amount;
  }
  let running = prior;
  const buckets = Array.from({ length: days }, (_, index) => {
    const current = date(start + index * day);
    running += daily.get(current) ?? 0n;
    return { start: current, settledAtoms: running.toString() };
  });
  const completed = Object.values(state.assignments).filter(assignment =>
    assignment.attempt?.contributorId === user.id && ['accepted', 'partially_accepted'].includes(assignment.state)).length;
  return { earnings: { from: date(start), to: date(end), cluster: 'devnet', decimals: 6,
    asset: 'USDC', scope: 'account', days, buckets, completed,
    totals: { settledAtoms: settled.toString(), pendingAtoms: pending.toString(), needsReviewAtoms: review.toString() },
    jobs: payouts.sort((left, right) => right.acceptedAt.localeCompare(left.acceptedAt)).slice(0, 100) } };
}

export async function mobileAccountRoute({ route, method, request, url, user, execute }) {
  const [, resource, id, action] = route;
  if (resource === 'account-earnings' && route.length === 2 && method === 'GET') {
    const days = Number(url.searchParams.get('days') ?? 30);
    requireCondition([7, 30, 90].includes(days), 'Choose 7, 30 or 90 days');
    return execute((state, now) => accountEarnings(state, user, days, now));
  }
  if (resource === 'phone-enrollments' && method === 'POST') {
    if (route.length === 2) {
      const input = await readJson(request, 4096);
      return execute((state, now) => phoneEnrollment(state, user, input, now));
    }
    if (route.length === 4 && action === 'complete') {
      const input = await readJson(request, 8192);
      return execute((state, now) => finishPhone(state, user, id, input, now));
    }
  }
  if (resource !== 'phones') return null;
  if (route.length === 2 && method === 'GET') {
    return execute(state => ({ phones: Object.values(state.phones).filter(phone => phone.ownerId === user.id).map(publicPhone) }));
  }
  if (route.length === 3 && ['PATCH', 'DELETE'].includes(method)) {
    const input = method === 'PATCH' ? exact(await readJson(request, 4096), ['label'], 'device name') : null;
    return execute((state, now) => {
      const phone = own(state.phones, id);
      missing(phone?.ownerId === user.id, 'Phone');
      if (method === 'DELETE') {
        delete state.phones[id];
        for (const [pendingId, pending] of Object.entries(state.phoneEnrollments)) {
          if (pending.ownerId === user.id && pending.binding.keyDigest === phone.keyDigest) delete state.phoneEnrollments[pendingId];
        }
        return { removed: true };
      }
      phone.label = label(input.label, 80);
      phone.updatedAt = new Date(now).toISOString();
      return { phone: publicPhone(phone) };
    });
  }
  return null;
}
