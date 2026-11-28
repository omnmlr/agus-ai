import { digest, hex256, stableJson } from './security.mjs';
import { demonstrationEmulator, demonstrationOwner, physicalTarget } from './pilot-policy.mjs';
import { publicInstallation } from './native-runtime.mjs';

const packageName = 'app.agus.preview.fixture';
const component = packageName + '.TestActivity';
const day = 86_400_000;

export async function installPublicDemonstration(store, pilot, apk, certificate, now) {
  const signerSha256 = certificate?.replaceAll(':', '').toLowerCase();
  if (!Buffer.isBuffer(apk) || apk.length === 0 || apk.length > 2_000_000 || !hex256(signerSha256)) {
    throw new Error('Public demonstration requires the packaged reviewed fixture and the existing Companion certificate');
  }
  const sha256 = digest(apk);
  const buildId = 'demo-build-' + sha256;
  const campaignId = 'demo-campaign-' + sha256;
  const task = {
    title: 'AGUS isolated app check', instructions: 'Run the reviewed offline check, remove the test app and submit the result.',
    kind: 'automated_test', runtimeClass: 'phone_cooperative', buildId, buildSha256: sha256, packageName,
    count: 1, maximumDurationSeconds: 180, minimumApi: 35, abi: null, maximumNetworkLatencyMs: null,
    skill: null, actions: ['describe', 'advance', 'describe'], scenario: 'app-launch', testUnits: 0,
    stopTestUnits: 0, trainingEligible: false, rubric: 'structured-outcome-v1',
  };
  pilot.reviewedBuilds.set(sha256, { sha256, packageName, component, signerSha256, publisherId: demonstrationOwner });
  pilot.demonstration = { campaignId };
  await store.transaction(async (state, addArtifact) => {
    if (!state.builds[buildId]) {
      await addArtifact(buildId, apk);
      state.builds[buildId] = { id: buildId, artifactId: buildId, ownerId: demonstrationOwner,
        sha256, packageName, name: 'AGUS reviewed demo', createdAt: new Date(now).toISOString() };
    }
    state.campaigns[campaignId] ??= {
      id: campaignId, ownerId: demonstrationOwner, publicDemonstration: true, state: 'active', revision: 1,
      revisions: [{ title: task.title, visibility: 'qualified_preview', contributorIds: [], tasks: [task], retentionDays: 7 }],
      createdAt: now, updatedAt: now, assignmentIds: [],
    };
  });
}

export function offerPublicDemonstration(state, user, now, pilot) {
  const campaign = state.campaigns[pilot.demonstration?.campaignId];
  if (!campaign || !Object.values(state.runtimes).some(installation => installation.ownerId === user.id
    && installation.tier === pilot.tier && installation.runtimeClass === 'phone_cooperative'
    && (installation.deviceTarget === demonstrationEmulator || (pilot.physicalPreview && installation.deviceTarget === physicalTarget))
    && publicInstallation(installation, now).readiness === 'ready')) return;
  const id = 'demo-assignment-' + digest(campaign.id + ':' + user.id);
  const previous = state.assignments[id];
  if (previous && !['expired', 'rejected', 'interrupted'].includes(previous.state)) return;
  const task = campaign.revisions[0].tasks[0];
  const deadlineAt = now + day;
  const terms = { campaignId: campaign.id, revision: 1, taskIndex: 0, slot: 0, buildSha256: task.buildSha256,
    deadlineAt, maximumDurationSeconds: task.maximumDurationSeconds, testUnits: 0, stopTestUnits: 0,
    evidence: 'structured_only', purpose: 'testing', trainingEligible: false };
  state.assignments[id] = {
    id, campaignId: campaign.id, campaignRevision: 1, ownerId: demonstrationOwner, demonstrationUserId: user.id,
    taskIndex: 0, slot: 0, state: 'open', deadlineAt, attempt: null, priorAttempts: [],
    terms, termsDigest: digest(stableJson(terms)), installationId: null, declines: [],
  };
}
