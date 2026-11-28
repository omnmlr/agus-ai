import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { badInput, decodeBase64, digest, hex256, object, requireCondition, stableJson } from './security.mjs';

export const physicalTarget = 'physical-arm64';
export const demonstrationEmulator = 'demo-emulator';
export const demonstrationOwner = '3ba1bc45-7602-4ee0-9e6c-05cb84afd52e';
export function isDevnetCampaignNetwork(network) {
  return network?.cluster === 'devnet'
    && network.genesis === 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
    && network.mint === '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
    && network.decimals === 6;
}
export const nativeClasses = ['phone_human', 'phone_cooperative'];
export const workProfilePolicy = 'managed-profile-v1';
export const sdkVersion = 'cooperative-v1';

export function exact(value, fields, label) {
  object(value, label);
  requireCondition(Object.keys(value).every(key => fields.includes(key)), 'Unexpected field in ' + label);
  return value;
}

export function integer(value, minimum, maximum, label) {
  requireCondition(Number.isSafeInteger(value) && value >= minimum && value <= maximum, 'Invalid ' + label);
  return value;
}

export function own(collection, id) {
  return typeof id === 'string' && Object.hasOwn(collection, id) ? collection[id] : undefined;
}

export function conflict(condition, message, code = 'state_conflict') {
  requireCondition(condition, message, code, 409);
}

export function missing(condition, label) {
  requireCondition(condition, label + ' not found', 'not_found', 404);
}

export function pilotConfig(env) {
  const flag = env.AGUS_PRODUCT_PILOT;
  const publicAccess = flag === 'public-demo';
  const paidPhysical = env.AGUS_NATIVE_PHYSICAL_DEVNET ?? '0';
  if (!['0', '1'].includes(paidPhysical) || (paidPhysical === '1' &&
      (!['private-preview', 'public-demo'].includes(flag) || env.AGUS_NATIVE_PHYSICAL_PREVIEW !== '1'))) {
    throw new Error('AGUS_NATIVE_PHYSICAL_DEVNET requires the private ARM64 preview');
  }
  if (!flag || flag === '0') return null;
  const hosted = flag === 'private-preview' || publicAccess;
  const physical = env.AGUS_NATIVE_PHYSICAL_PREVIEW ?? '0';
  if (!['0', '1'].includes(physical)) throw new Error('AGUS_NATIVE_PHYSICAL_PREVIEW must be 0 or 1');
  if (!hosted && flag !== '1') throw new Error('AGUS_PRODUCT_PILOT has an unsupported value');
  if (!hosted && (env.NODE_ENV === 'production' || !['127.0.0.1', '::1', 'localhost'].includes(env.HOST ?? '127.0.0.1'))) {
    throw new Error('AGUS_PRODUCT_PILOT requires a local non-production listener');
  }
  const personIds = value => (value ?? '').split(',').map(id => id.trim()).filter(Boolean);
  const validPersonId = id => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
  const members = personIds(env.AGUS_PILOT_MEMBER_IDS);
  const publishers = new Set(personIds(env.AGUS_PILOT_PUBLISHER_IDS));
  if (hosted && (env.NODE_ENV !== 'production' || !env.AGUS_DATABASE_URL ||
    env.AGUS_PUBLIC_ORIGIN !== 'https://agusai.grindcity.app' || (!publicAccess && !members.length) || members.length > 40 ||
    members.some(id => !validPersonId(id)))) {
    throw new Error('AGUS_PRODUCT_PILOT private-preview requires production Postgres, the AGUS HTTPS origin and an explicit person allowlist');
  }

  if (publishers.size > 40 || [...publishers].some(id => !validPersonId(id) || id === demonstrationOwner)) {
    throw new Error('AGUS_PILOT_PUBLISHER_IDS must contain only approved account IDs');
  }

  let key;
  try {
    key = createPrivateKey({ key: Buffer.from(env.AGUS_NATIVE_MANIFEST_PKCS8 ?? '', 'base64'), format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') throw new Error();
  } catch {
    throw new Error('AGUS_NATIVE_MANIFEST_PKCS8 must be a disposable P-256 PKCS8 key');
  }
  let entries;
  try {
    entries = JSON.parse(env.AGUS_NATIVE_REVIEWED_BUILDS ?? '[]');
    if (!Array.isArray(entries) || entries.length > 16 || (hosted && !publicAccess && !entries.length)) throw new Error();
    for (const entry of entries) {
      exact(entry, ['sha256', 'packageName', 'signerSha256', 'component', 'publisherId'], 'reviewed workload');
      if (!hex256(entry.sha256) || !hex256(entry.signerSha256)
        || typeof entry.packageName !== 'string' || entry.packageName.length > 120
        || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/.test(entry.packageName)
        || entry.packageName.startsWith('com.android.') || entry.packageName.startsWith('com.google.android.')
        || ['app.agus.runtime.preview', 'app.agus.companion'].includes(entry.packageName)
        || (hosted && !(publicAccess ? publishers.has(entry.publisherId) : members.includes(entry.publisherId)))
        || (entry.publisherId !== undefined && !validPersonId(entry.publisherId))) throw new Error();
      const component = entry.component ?? '.TestActivity';
      if (typeof component !== 'string' || component.length > 120 || !/^(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(component)) throw new Error();
      entry.component = entry.packageName + component;
    }
    if (new Set(entries.map(entry => entry.sha256)).size !== entries.length) throw new Error();
  } catch {
    throw new Error('AGUS_NATIVE_REVIEWED_BUILDS must list exact local preview APK, package, and signer digests');
  }
  const reviewerIds = personIds(env.AGUS_PILOT_REVIEWER_IDS);
  if (reviewerIds.length > 30 || reviewerIds.some(id => !validPersonId(id) || (hosted && !publicAccess && !members.includes(id)))) {
    throw new Error('AGUS_PILOT_REVIEWER_IDS must contain local person IDs');
  }
  return {
    tier: publicAccess ? 'public-demo' : hosted ? 'private-preview' : 'development',
    publicAccess,
    publisherIds: publishers,
    physicalPreview: physical === '1',
    physicalDevnet: paidPhysical === '1',
    memberIds: hosted && !publicAccess ? new Set(members) : null,
    reviewerIds: new Set(reviewerIds),
    manifestSigningKey: key,
    manifestKeyId: digest(createPublicKey(key).export({ format: 'der', type: 'spki' })),
    reviewedBuilds: new Map(entries.map(entry => [entry.sha256, entry])),
  };
}

export function pilotMember(pilot, id) {
  return !pilot.memberIds || pilot.memberIds.has(id);
}

export function pilotPublisher(pilot, id) {
  return !pilot.publicAccess || pilot.publisherIds.has(id);
}

export function hostedAssignmentAllowed(pilot, campaign, assignment, installation) {
  if (!pilot.publicAccess) return !campaign?.publicDemonstration;
  if (installation.tier !== pilot.tier) return false;
  if (campaign?.publicDemonstration) {
    return campaign.id === pilot.demonstration?.campaignId && assignment.demonstrationUserId === installation.ownerId
      && (installation.deviceTarget === demonstrationEmulator || (installation.deviceTarget === physicalTarget && pilot.physicalPreview));
  }
  return installation.deviceTarget !== demonstrationEmulator
    && campaign?.revisions[assignment.campaignRevision - 1]?.visibility === 'invited'
    && pilotPublisher(pilot, assignment.ownerId);
}

export function reviewedWorkload(pilot, build, publisherId) {
  const review = pilot.reviewedBuilds.get(build.sha256);
  if (review?.packageName === build.packageName && (!review.publisherId || review.publisherId === publisherId)) {
    const { publisherId: _owner, ...workload } = review;
    return workload;
  }
  return null;
}

export function reviewedPhysicalWorkload(pilot, task, build, publisherId) {
  const human = task.runtimeClass === 'phone_human' && task.kind === 'human_test';
  const cooperative = task.runtimeClass === 'phone_cooperative' && task.kind === 'automated_test'
    && task.actions?.join(',') === 'describe,advance,describe';
  return pilot?.physicalPreview === true && (human || cooperative) && task.abi === 'arm64-v8a' && task.scenario === 'app-launch'
    && task.testUnits === 0 && task.stopTestUnits === 0 && !task.trainingEligible
    && build?.packageName === 'app.agus.preview.fixture'
    && reviewedWorkload(pilot, build, publisherId)?.component === 'app.agus.preview.fixture.TestActivity';
}

export function physicalAssignmentAllowed(pilot, task, build, publisherId, campaign, assignment) {
  const reviewed = reviewedPhysicalWorkload(pilot, task, build, publisherId);
  if (!reviewed || !task.compensation) return reviewed;
  const quote = campaign?.escrow?.quote;
  const revision = campaign?.revisions[assignment?.campaignRevision - 1];
  const terms = assignment?.terms.compensation;
  return pilot.physicalDevnet === true && task.runtimeClass === 'phone_cooperative'
    && revision?.visibility === 'invited'
    && [...pilot.reviewerIds].some(id => id !== publisherId && !revision.contributorIds.includes(id))
    && Boolean(campaign.escrow.funding) && quote?.revisionSha256 === revision.sha256
    && isDevnetCampaignNetwork(quote.network) && isDevnetCampaignNetwork(terms?.network)
    && terms.amountAtoms === task.compensation.amountAtoms && terms.partialAtoms === task.compensation.partialAtoms;
}

export function p256PublicKey(encoded) {
  const bytes = decodeBase64(encoded, 'P-256 public key', 120);
  try {
    const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1'
      && key.export({ format: 'der', type: 'spki' }).equals(bytes)) return key;
  } catch { /* Report the stable validation error below. */ }
  throw badInput('P-256 public key');
}

export function manifestEnvelope(pilot, document) {
  const bytes = Buffer.from(stableJson(document));
  return {
    encoding: 'base64', alg: 'ECDSA-P256-SHA256-DER', keyId: pilot.manifestKeyId,
    payload: bytes.toString('base64'), sha256: digest(bytes),
    signature: sign('sha256', bytes, pilot.manifestSigningKey).toString('base64'),
  };
}

export function verifyNativeProof(publicKey, input, maxBytes = 8_192) {
  exact(input, ['payload', 'signature'], 'signed proof');
  const bytes = decodeBase64(input.payload, 'signed payload', maxBytes);
  const signature = decodeBase64(input.signature, 'DER signature', 72);
  requireCondition(verify('sha256', bytes, p256PublicKey(publicKey), signature),
    'Signature verification failed', 'invalid_proof', 403);
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw badInput('signed payload'); }
  object(value, 'signed payload');
  return { value, sha256: digest(bytes) };
}

export function qualifyingPolicy(policy) {
  exact(policy, ['managed', 'profileOwner', 'crossProfileCopyBlocked', 'unlocked', 'foreground',
    'installerRestricted', 'apiLevel', 'charging', 'batteryPercent', 'availableStorageMiB', 'thermalStatus',
    'abi', 'networkLatencyMs'], 'profile policy');
  for (const key of ['managed', 'profileOwner', 'crossProfileCopyBlocked', 'unlocked', 'foreground',
    'installerRestricted', 'charging']) requireCondition(typeof policy[key] === 'boolean', 'Invalid policy field ' + key);
  integer(policy.apiLevel, 1, 100, 'API level');
  integer(policy.batteryPercent, 0, 100, 'battery percentage');
  integer(policy.availableStorageMiB, 0, 10_000_000, 'storage availability');
  integer(policy.thermalStatus, 0, 6, 'thermal status');
  if (policy.networkLatencyMs !== undefined) integer(policy.networkLatencyMs, 0, 60_000, 'network round-trip');
  requireCondition(['arm64-v8a', 'x86_64', 'other'].includes(policy.abi), 'Invalid profile ABI');
  return policy.managed && policy.profileOwner && policy.crossProfileCopyBlocked && policy.unlocked
    && policy.foreground && policy.installerRestricted && policy.apiLevel >= 35
    && policy.batteryPercent >= 25 && policy.availableStorageMiB >= 200
    && policy.thermalStatus <= 2 && policy.abi !== 'other';
}

export function boundJson(value, depth = 0) {
  requireCondition(depth <= 12, 'Pilot input is nested too deeply');
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) boundJson(child, depth + 1);
  }
}
